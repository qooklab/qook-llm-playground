// POST /v1/chat/completions
// 흐름: 요청 검증(zod) → 모델 선택(planRoute) → 제공사 호출과 전환(runWithFallback) → 응답 반환.
// 응답 보고 방식은 freellmapi와 같습니다: X-Routed-Via, X-Fallback-Attempts, X-Fallback-Trail 헤더와
// 본문의 _routed_via 필드(비스트리밍)로 실제 응답한 제공사·모델과 전환 여부를 알려 줍니다.

import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { ApiErrorBody, ChatCompletionResponse, RoutedVia } from '@qook/shared';
import { FallbackExhaustedError, runWithFallback } from '../fallback.js';
import { safeHeaderValue } from '../lib/freellmapi-adapted.js';
import type { ProviderRegistry } from '../providers/index.js';
import { planRoute, RouteError, type CooldownTracker } from '../router.js';
import type { UsageTracker } from '../usage.js';
import { findModel } from '@qook/shared';

const chatSchema = z.object({
  model: z.string().trim().min(1).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['system', 'user', 'assistant']),
        content: z.string(),
      }),
    )
    .min(1, 'messages에 메시지가 하나 이상 있어야 합니다.'),
  stream: z.boolean().optional(),
  temperature: z.number().min(0).max(2).optional(),
  max_tokens: z.number().int().positive().max(32_768).optional(),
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
    const opts = { temperature: body.temperature, max_tokens: body.max_tokens, signal: clientAbort.signal };

    try {
      const plan = planRoute(body.model, registry, cooldowns, settings.autoOrder);

      if (!body.stream) {
        const { value, routed } = await runWithFallback(plan, registry, cooldowns, (p, m) =>
          p.chat(m.upstreamId, body.messages, opts),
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
        p.stream(m.upstreamId, body.messages, { ...opts, firstTokenTimeoutMs: ctx.hasNext ? settings.firstTokenTimeoutMs : undefined }),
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
