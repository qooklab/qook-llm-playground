// OpenAI 호환 /chat/completions 어댑터입니다. Groq와 Gemini 모두 이 클래스 하나로 호출합니다.
// 구조는 freellmapi의 OpenAICompatProvider(server/src/providers/openai-compat.ts)와
// BaseProvider(server/src/providers/base.ts)를 참고해 필요한 부분만 새로 작성했습니다.

import type { ChatCompletionChunk, ChatCompletionResponse, ChatMessage, ProviderId, QuotaInfo, ReasoningEffort } from '@qook/shared';
import { parseRetryAfterMs } from '../lib/freellmapi-adapted.js';
import { ProviderError } from './errors.js';

export type FetchLike = typeof fetch;

export interface CallOptions {
  temperature?: number;
  max_tokens?: number;
  /** 클라이언트 연결이 끊기면 업스트림 요청도 멈춥니다. */
  signal?: AbortSignal;
  /** 생각 깊이. 이 설정을 받는 모델에만 넘깁니다 (chat.ts가 catalog를 보고 정합니다). */
  reasoningEffort?: ReasoningEffort;
  /** 스트리밍에서 첫 조각을 기다리는 시간. 넘으면 시간 초과로 실패해서 다음 후보로 넘어갈 수 있습니다. */
  firstTokenTimeoutMs?: number;
}

export interface ProviderAdapter {
  id: ProviderId;
  chat(model: string, messages: ChatMessage[], opts: CallOptions): Promise<{ response: ChatCompletionResponse; quota?: QuotaInfo }>;
  /** 답의 첫 글자를 받은 뒤에 돌려줍니다. 그 전의 실패(생각만 하다 끝난 경우 포함)는 여기서 던집니다. */
  stream(model: string, messages: ChatMessage[], opts: CallOptions): Promise<{ chunks: AsyncGenerator<ChatCompletionChunk>; quota?: QuotaInfo }>;
}

/**
 * 응답 헤더에서 남은 사용량을 읽습니다. Groq는 x-ratelimit-* 헤더를 보냅니다
 * (https://console.groq.com/docs/rate-limits). 헤더가 하나도 없으면 undefined.
 */
export function readQuota(headers: Headers): QuotaInfo | undefined {
  const num = (name: string) => {
    const v = headers.get(name);
    if (v === null || v.trim() === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const str = (name: string) => headers.get(name) ?? undefined;
  const quota: QuotaInfo = {
    requestsLimit: num('x-ratelimit-limit-requests'),
    requestsRemaining: num('x-ratelimit-remaining-requests'),
    requestsReset: str('x-ratelimit-reset-requests'),
    tokensLimit: num('x-ratelimit-limit-tokens'),
    tokensRemaining: num('x-ratelimit-remaining-tokens'),
    tokensReset: str('x-ratelimit-reset-tokens'),
  };
  return Object.values(quota).some((v) => v !== undefined) ? quota : undefined;
}

interface Settings {
  id: ProviderId;
  name: string;
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  fetch: FetchLike;
}

/** 스트림 도중 이만큼 아무것도 오지 않으면 끊습니다. */
const STREAM_IDLE_MS = 60_000;

export class OpenAICompatProvider implements ProviderAdapter {
  readonly id: ProviderId;

  constructor(private readonly s: Settings) {
    this.id = s.id;
  }

  private body(model: string, messages: ChatMessage[], opts: CallOptions, stream: boolean) {
    // 엄격한 제공사(Groq 등)를 위해 허용된 필드만 보냅니다 (원본 STRICT_PLATFORMS와 같은 취지).
    const body: Record<string, unknown> = {
      model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      stream,
    };
    if (opts.temperature !== undefined) body.temperature = opts.temperature;
    if (opts.max_tokens !== undefined) body.max_tokens = opts.max_tokens;
    if (opts.reasoningEffort !== undefined) body.reasoning_effort = opts.reasoningEffort;
    return JSON.stringify(body);
  }

  /** 요청을 보내고, 성공 상태 코드면 Response를 돌려줍니다. 실패면 ProviderError를 던집니다. */
  private async send(model: string, payload: string, controller: AbortController): Promise<Response> {
    let res: Response;
    try {
      res = await this.s.fetch(`${this.s.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.s.apiKey}`,
        },
        body: payload,
        signal: controller.signal,
      });
    } catch (err) {
      throw this.transportError(model, err, controller);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new ProviderError(
        `${this.s.name} API 오류 ${res.status}: ${extractMessage(text) || res.statusText}`,
        this.id,
        model,
        res.status,
        parseRetryAfterMs(res.headers.get('retry-after')),
      );
    }
    return res;
  }

  private transportError(model: string, err: unknown, controller: AbortController): ProviderError {
    if (controller.signal.aborted) {
      const reason = controller.signal.reason;
      const timedOut = reason instanceof Error && reason.name === 'TimeoutError';
      return new ProviderError(
        timedOut ? `${this.s.name} 응답 시간 초과` : `${this.s.name} 요청이 취소되었습니다`,
        this.id,
        model,
        undefined,
        undefined,
        timedOut ? 'timeout' : 'network',
      );
    }
    const msg = err instanceof Error ? err.message : String(err);
    return new ProviderError(`${this.s.name} 연결 실패: ${msg}`, this.id, model, undefined, undefined, 'network');
  }

  /** 시간 제한과 클라이언트 취소를 하나의 AbortController로 묶습니다. */
  private controller(signal?: AbortSignal, initialMs?: number): { controller: AbortController; clear: () => void; reset: (ms: number) => void } {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const reset = (ms: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), ms);
    };
    reset(initialMs ?? this.s.timeoutMs);
    const onAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', onAbort, { once: true });
    const clear = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    return { controller, clear, reset };
  }

  async chat(model: string, messages: ChatMessage[], opts: CallOptions): Promise<{ response: ChatCompletionResponse; quota?: QuotaInfo }> {
    const { controller, clear } = this.controller(opts.signal);
    try {
      const res = await this.send(model, this.body(model, messages, opts, false), controller);
      let data: ChatCompletionResponse;
      try {
        data = (await res.json()) as ChatCompletionResponse;
      } catch (err) {
        throw this.transportError(model, err, controller);
      }
      const content = data?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || content.length === 0) {
        // 생각하는 모델(GPT-OSS 등)은 max_tokens를 생각하는 데 다 쓰면 답변이 빈 채로 'length'로 끝납니다.
        // 제공사 장애가 아니므로 쉬게 하지 않고, 자동 모드에서는 다른 모델로 넘깁니다(생각하지 않는 모델은
        // 같은 max_tokens로도 답할 수 있습니다). 모두 실패하거나 직접 고른 모델이면 400으로 알립니다.
        if (data?.choices?.[0]?.finish_reason === 'length') {
          throw new ProviderError(
            `max_tokens가 너무 작아 ${this.s.name} 모델이 답을 쓰기 전에 멈췄습니다. max_tokens를 늘리거나 빼고 다시 보내세요.`,
            this.id,
            model,
            undefined,
            undefined,
            'cutoff',
          );
        }
        throw new ProviderError(`${this.s.name}가 빈 응답을 보냈습니다`, this.id, model, undefined, undefined, 'empty');
      }
      return { response: data, quota: readQuota(res.headers) };
    } finally {
      clear();
    }
  }

  async stream(
    model: string,
    messages: ChatMessage[],
    opts: CallOptions,
  ): Promise<{ chunks: AsyncGenerator<ChatCompletionChunk>; quota?: QuotaInfo }> {
    const firstMs = opts.firstTokenTimeoutMs ? Math.min(opts.firstTokenTimeoutMs, this.s.timeoutMs) : undefined;
    const { controller, clear, reset } = this.controller(opts.signal, firstMs);
    let res: Response;
    try {
      res = await this.send(model, this.body(model, messages, opts, true), controller);
    } catch (err) {
      clear();
      throw err;
    }
    if (!res.body) {
      clear();
      throw new ProviderError(`${this.s.name}가 빈 스트림을 보냈습니다`, this.id, model, undefined, undefined, 'empty');
    }

    const chunks = readSse(res.body);
    const self = this;
    // 답의 첫 글자가 나올 때까지 미리 읽어 둡니다. 시작 직후의 실패뿐 아니라, 생각만 하다
    // 답 없이 끝난 경우도 응답을 보내기 전이라 전환 루프가 다른 모델로 넘길 수 있습니다.
    // (freellmapi #2535와 같은 취지. 생각하는 조각이 오는 동안은 살아 있는 것이므로, 첫 조각 뒤에는
    //  첫 글자 제한 시간이 아니라 조각 사이 제한 시간을 씁니다.)
    const held: ChatCompletionChunk[] = [];
    let finish: string | null = null;
    while (true) {
      let next: IteratorResult<ChatCompletionChunk>;
      try {
        next = await chunks.next();
      } catch (err) {
        clear();
        throw err instanceof ProviderError ? err : self.transportError(model, err, controller);
      }
      if (next.done) {
        clear();
        controller.abort();
        if (finish === 'length') {
          throw new ProviderError(
            `max_tokens가 너무 작아 ${this.s.name} 모델이 답을 쓰기 전에 멈췄습니다. max_tokens를 늘리거나 빼고 다시 보내세요.`,
            this.id,
            model,
            undefined,
            undefined,
            'cutoff',
          );
        }
        throw new ProviderError(
          held.length > 0 ? `${this.s.name} 모델이 답 없이 끝났습니다` : `${this.s.name}가 빈 스트림을 보냈습니다`,
          this.id,
          model,
          undefined,
          undefined,
          'empty',
        );
      }
      reset(STREAM_IDLE_MS);
      held.push(next.value);
      const choice = next.value.choices?.[0];
      finish = choice?.finish_reason ?? finish;
      if (typeof choice?.delta?.content === 'string' && choice.delta.content.length > 0) break;
    }

    async function* rest(): AsyncGenerator<ChatCompletionChunk> {
      try {
        yield* held;
        while (true) {
          let next: IteratorResult<ChatCompletionChunk>;
          try {
            next = await chunks.next();
          } catch (err) {
            throw err instanceof ProviderError ? err : self.transportError(model, err, controller);
          }
          if (next.done) return;
          reset(STREAM_IDLE_MS);
          yield next.value;
        }
      } finally {
        clear();
        controller.abort();
      }
    }
    return { chunks: rest(), quota: readQuota(res.headers) };

    async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<ChatCompletionChunk> {
      const reader = body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = buffer.search(/\r?\n\r?\n/)) !== -1) {
            const event = buffer.slice(0, idx);
            buffer = buffer.slice(idx).replace(/^\r?\n\r?\n/, '');
            const data = event
              .split(/\r?\n/)
              .filter((l) => l.startsWith('data:'))
              .map((l) => l.slice(5).trimStart())
              .join('\n');
            if (!data) continue;
            if (data === '[DONE]') return;
            let parsed: unknown;
            try {
              parsed = JSON.parse(data);
            } catch {
              continue;
            }
            const errBody = (parsed as { error?: { message?: string; code?: number } }).error;
            if (errBody) {
              throw new ProviderError(
                `${self.s.name} 스트림 오류: ${errBody.message ?? '알 수 없는 오류'}`,
                self.id,
                model,
                typeof errBody.code === 'number' ? errBody.code : undefined,
                undefined,
                'stream',
              );
            }
            yield parsed as ChatCompletionChunk;
          }
        }
      } finally {
        reader.releaseLock();
      }
    }
  }
}

/** 제공사 오류 본문에서 사람이 읽을 메시지를 꺼냅니다. Gemini는 배열로 감싸 보내기도 합니다. */
function extractMessage(text: string): string {
  if (!text) return '';
  try {
    let parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) parsed = parsed[0];
    const error = (parsed as { error?: { message?: string; metadata?: { raw?: unknown } } })?.error;
    // OpenRouter는 message에 'Provider returned error'만 넣고, 실제 이유는 metadata.raw에 둡니다.
    const raw = error?.metadata?.raw;
    if (typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 300);
    const msg = error?.message;
    if (msg) return msg.slice(0, 300);
  } catch {
    /* 본문이 JSON이 아니면 앞부분만 씁니다 */
  }
  return text.slice(0, 300);
}
