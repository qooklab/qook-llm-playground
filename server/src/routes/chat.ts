// POST /v1/chat/completions
// 흐름: 요청 검증(zod) → 모델 선택(planRoute) → 제공사 호출과 전환(runWithFallback) → 응답 반환.
// 응답 보고 방식은 freellmapi와 같습니다: X-Routed-Via, X-Fallback-Attempts, X-Fallback-Trail 헤더와
// 본문의 _routed_via 필드(비스트리밍)로 실제 응답한 제공사·모델과 전환 여부를 알려 줍니다.

import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { hasImages, type ApiErrorBody, type ChatCompletionResponse, type ModelInfo, type RoutedVia } from '@qook/shared';
import { FallbackExhaustedError, runWithFallback } from '../fallback.js';
import { safeHeaderValue } from '../lib/freellmapi-adapted.js';
import type { ProviderRegistry } from '../providers/index.js';
import { planRoute, RouteError, type CooldownTracker } from '../router.js';
import type { UsageTracker } from '../usage.js';
import { findModel } from '@qook/shared';

/** 한 번에 보낼 수 있는 사진 수 (대화에 쌓인 것 포함) */
export const MAX_IMAGES = 8;
// 사진은 화면에서 줄인 파일 자체(data: 주소)만 받습니다. 인터넷 주소는 받지 않아서,
// 서버나 제공사가 남이 준 주소에 접속하는 일이 없습니다.
const IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

const contentPart = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({
    type: z.literal('image_url'),
    image_url: z.object({ url: z.string().regex(IMAGE_DATA_URL, '사진은 data:image/...;base64 형식(png, jpeg, webp, gif)만 받습니다.') }),
  }),
]);

const chatSchema = z.object({
  model: z.string().trim().min(1).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['system', 'user', 'assistant']),
        content: z.union([z.string(), z.array(contentPart).min(1)]),
      }),
    )
    .min(1, 'messages에 메시지가 하나 이상 있어야 합니다.')
    .refine(
      (messages) => messages.reduce((n, m) => n + (Array.isArray(m.content) ? m.content.filter((p) => p.type === 'image_url').length : 0), 0) <= MAX_IMAGES,
      `사진은 한 번에 ${MAX_IMAGES}장까지 보낼 수 있습니다.`,
    )
    .refine((messages) => messages.every((m) => m.role === 'user' || typeof m.content === 'string'), '사진은 user 메시지에만 넣을 수 있습니다.'),
  stream: z.boolean().optional(),
  temperature: z.number().min(0).max(2).optional(),
  max_tokens: z.number().int().positive().max(32_768).optional(),
  reasoning_effort: z.enum(['low', 'medium', 'high']).optional(),
});

export function errorBody(message: string, type: string, code?: string, extra?: Partial<ApiErrorBody['error']>): ApiErrorBody {
  return { error: { message, type, code, ...extra } };
}

function setRoutingHeaders(res: Response, routed: RoutedVia): void {
  res.setHeader('X-Routed-Via', safeHeaderValue(routed.publicId));
  res.setHeader('X-Routing-Mode', routed.auto ? 'auto' : 'fixed');
  // 제공사가 알려 준 남은 사용량을 그대로 전달합니다 (Groq만 해당, Gemini는 알려 주지 않음).
  const q = routed.quota;
  if (q) {
    const pairs: Array<[string, number | string | undefined]> = [
      ['X-Quota-Requests-Limit', q.requestsLimit],
      ['X-Quota-Requests-Remaining', q.requestsRemaining],
      ['X-Quota-Requests-Reset', q.requestsReset],
      ['X-Quota-Tokens-Limit', q.tokensLimit],
      ['X-Quota-Tokens-Remaining', q.tokensRemaining],
      ['X-Quota-Tokens-Reset', q.tokensReset],
    ];
    for (const [name, value] of pairs) {
      if (value !== undefined) res.setHeader(name, safeHeaderValue(String(value)));
    }
  }
  if (routed.attempts.length > 0) {
    res.setHeader('X-Fallback-Attempts', String(routed.attempts.length));
    const trail = routed.attempts.map((a) => `${a.provider}/${a.model}=${a.errorClass}`).join('; ');
    res.setHeader('X-Fallback-Trail', safeHeaderValue(trail, 512));
  }
}

function sendFailure(res: Response, err: unknown): void {
  if (err instanceof RouteError) {
    res.status(err.status).json(errorBody(err.message, 'routing_error', err.code));
    return;
  }
  if (err instanceof FallbackExhaustedError) {
    if (err.attempts.length > 0) {
      res.setHeader('X-Fallback-Attempts', String(err.attempts.length));
    }
    // 한도 초과이고 제공사가 시간을 알려 줬으면, 표준 헤더로 그대로 전합니다.
    if (err.status === 429 && err.retryAfterMs !== undefined) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(err.retryAfterMs / 1000))));
    }
    res.status(err.status).json(errorBody(err.message, 'upstream_error', 'upstream_failed', { attempts: err.attempts }));
    return;
  }
  console.error('[chat] 예상하지 못한 오류', err);
  res.status(500).json(errorBody('서버 내부 오류가 발생했습니다.', 'server_error'));
}

export function chatRouter(
  registry: ProviderRegistry,
  cooldowns: CooldownTracker,
  usage?: UsageTracker,
  settings: { firstTokenTimeoutMs?: number; autoOrder?: string[] } = {},
): Router {
  const router = Router();

  /** 성공한 요청과 그 앞에 실패한 시도를 사용량 기록에 남깁니다. */
  const recordRouted = (routed: RoutedVia) => {
    if (!usage) return;
    for (const a of routed.attempts) usage.recordFailure(a.provider);
    const model = findModel(routed.publicId);
    if (model) usage.recordSuccess(model, routed.quota);
  };

  router.post('/chat/completions', async (req: Request, res: Response) => {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      res
        .status(400)
        .json(errorBody(`잘못된 요청입니다: ${first?.path.join('.') || 'body'} — ${first?.message}`, 'invalid_request_error'));
      return;
    }
    const body = parsed.data;

    // 클라이언트가 연결을 끊으면 업스트림 요청도 멈춥니다.
    const clientAbort = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) clientAbort.abort();
    });
    const needsVision = hasImages(body.messages);
    const base = { temperature: body.temperature, signal: clientAbort.signal };
    /** 사진 질문에서 max_tokens를 안 정했으면 모델에 적어 둔 값을 씁니다 (Groq Qwen의 분당 출력 한도 때문). */
    const optsFor = (m: ModelInfo) => ({
      ...base,
      max_tokens: body.max_tokens ?? (needsVision ? m.visionMaxTokens : undefined),
      // 생각 깊이는 그 값을 받는다고 문서에서 확인한 모델에만 넘깁니다. 모르는 값을 보내면 거절하는 서비스가 있습니다.
      reasoningEffort: body.reasoning_effort && m.reasoningEfforts?.includes(body.reasoning_effort) ? body.reasoning_effort : undefined,
    });

    try {
      const plan = planRoute(body.model, registry, cooldowns, settings.autoOrder, { needsVision });

      if (!body.stream) {
        const { value, routed } = await runWithFallback(plan, registry, cooldowns, (p, m) =>
          p.chat(m.upstreamId, body.messages, optsFor(m)),
        );
        if (value.quota) routed.quota = value.quota;
        recordRouted(routed);
        setRoutingHeaders(res, routed);
        const out: ChatCompletionResponse = { ...value.response, model: routed.publicId, _routed_via: routed };
        res.json(out);
        return;
      }

      // 자동 모드에서 넘어갈 다른 제공사가 남아 있을 때만 첫 조각을 짧게 기다립니다.
      // 직접 고른 모델이나 마지막 후보는 느려도 끝까지 기다립니다.
      const { value: opened, routed } = await runWithFallback(plan, registry, cooldowns, (p, m, ctx) =>
        p.stream(m.upstreamId, body.messages, { ...optsFor(m), firstTokenTimeoutMs: ctx.hasNext ? settings.firstTokenTimeoutMs : undefined }),
      );
      const chunks = opened.chunks;
      if (opened.quota) routed.quota = opened.quota;
      recordRouted(routed);
      setRoutingHeaders(res, routed);
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();

      try {
        for await (const chunk of chunks) {
          if (clientAbort.signal.aborted) break;
          res.write(`data: ${JSON.stringify({ ...chunk, model: routed.publicId })}\n\n`);
        }
        if (!clientAbort.signal.aborted) res.write('data: [DONE]\n\n');
      } catch (err) {
        // 이미 응답을 보내기 시작했으므로 전환할 수 없습니다. 오류 이벤트를 보내고 끝냅니다.
        const message = err instanceof Error ? err.message : String(err);
        res.write(`data: ${JSON.stringify(errorBody(`응답 도중 연결이 끊겼습니다: ${message}`, 'stream_error'))}\n\n`);
      }
      res.end();
    } catch (err) {
      if (clientAbort.signal.aborted) return;
      if (usage && err instanceof FallbackExhaustedError) for (const a of err.attempts) usage.recordFailure(a.provider);
      sendFailure(res, err);
    }
  });

  return router;
}
