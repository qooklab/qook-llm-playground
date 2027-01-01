import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatCompletionResponse, ProviderId } from '@qook/shared';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findModel } from '@qook/shared';
import { createApp } from '../app.js';
import { runWithFallback } from '../fallback.js';
import { ProviderError } from '../providers/errors.js';
import { createRegistry } from '../providers/index.js';
import { CooldownTracker } from '../router.js';
import type { AppConfig } from '../env.js';

type Reply = { status: number; body?: unknown; headers?: Record<string, string>; sse?: string[]; delayMs?: number };

/** GET /models에 돌려줄 제공사별 모델 목록 (모델 목록 점검 테스트용) */
let modelLists: Partial<Record<ProviderId, string[]>> = {};
type Script = (provider: ProviderId, model: string, stream: boolean) => Reply;

/** 음성 인식 요청 기록과, 제공사 대신 돌려줄 응답 */
let speechCalls: Array<{ model: string; language: string | null; fileName: string; size: number }> = [];
let speechReply: { status: number; body: unknown } = { status: 200, body: { text: ' 안녕하세요 ' } };

/** 제공사 대신 응답하는 가짜 fetch. 호출 기록도 남깁니다. */
function mockFetch(script: Script) {
  const calls: Array<{ provider: string; model: string; auth: string | null }> = [];
  /** 제공사에 보낸 본문 그대로 */
  const bodies: Array<Record<string, unknown>> = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const provider: ProviderId = url.includes('groq.com') ? 'groq' : url.includes('openrouter.ai') ? 'openrouter' : url.includes('cohere.ai') ? 'cohere' : 'gemini';
    if (url.endsWith('/key')) {
      return new Response(JSON.stringify({ data: { free_model_daily_requests: { used: 7, limit: 50, remaining: 43 } } }), { status: 200 });
    }
    if (url.endsWith('/models')) {
      const list = modelLists[provider];
      if (!list) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ data: list.map((id) => ({ id })) }), { status: 200 });
    }
    if (url.endsWith('/audio/transcriptions')) {
      const form = init?.body as FormData;
      const file = form.get('file') as File;
      speechCalls.push({ model: String(form.get('model')), language: form.get('language') as string | null, fileName: file.name, size: file.size });
      return new Response(JSON.stringify(speechReply.body), { status: speechReply.status });
    }
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    calls.push({ provider, model: body.model, auth: new Headers(init?.headers).get('authorization') });
    const r = script(provider, body.model, Boolean(body.stream));
    if (r.delayMs) {
      // 느린 제공사 흉내: 기다리는 동안 요청이 취소되면 fetch처럼 실패합니다.
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, r.delayMs);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(init.signal!.reason);
        });
      });
    }
    if (r.sse) {
      const text = r.sse.map((d) => `data: ${d}\n\n`).join('');
      return new Response(text, { status: r.status, headers: { 'content-type': 'text/event-stream', ...r.headers } });
    }
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status, headers: { 'content-type': 'application/json', ...r.headers } });
  }) as typeof fetch;
  return { impl, calls, bodies };
}

function completion(text: string, model: string): Reply {
  return {
    status: 200,
    body: {
      id: 'x',
      object: 'chat.completion',
      created: 1,
      model,
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    },
  };
}

/** 전환 규칙 테스트가 catalog의 순위 변경에 흔들리지 않도록, 테스트용 자동 순서를 고정합니다. */
const TEST_AUTO_ORDER = [
  'gemini/gemini-3.8-flash',
  'groq/openai/gpt-oss-120b',
  'gemini/gemini-3.5-flash-lite',
  'groq/openai/gpt-oss-20b',
  'cohere/command-a-plus-05-2026',
  'openrouter/nvidia/nemotron-3-ultra-550b-a55b:free',
];

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  modelLists = {};
  speechCalls = [];
  speechReply = { status: 200, body: { text: ' 안녕하세요 ' } };
});

async function start(keys: AppConfig['apiKeys'], script: Script, extra: Partial<AppConfig> = {}) {
  const config: AppConfig = { port: 0, host: '127.0.0.1', apiKeys: keys, upstreamTimeoutMs: 5000, autoOrder: TEST_AUTO_ORDER, ...extra };
  const fetchMock = mockFetch(script);
  const { app } = createApp(config, { fetch: fetchMock.impl });
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  return { base, post, calls: fetchMock.calls, bodies: fetchMock.bodies };
}

const msgs = [{ role: 'user', content: '안녕하세요' }];
const BOTH = { groq: 'gk', gemini: 'gm' };

describe('POST /v1/chat/completions', () => {
  it('auto: 첫 제공사가 429면 다른 제공사로 전환하고 전환 여부를 알려 준다', async () => {
    const { post, calls } = await start(BOTH, (p, m) =>
      p === 'gemini' ? { status: 429, body: { error: { message: 'quota' } }, headers: { 'retry-after': '20' } } : completion('네, 안녕하세요', m),
    );
    const res = await post({ model: 'auto', messages: msgs });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-routed-via')).toBe('groq/openai/gpt-oss-120b');
    expect(res.headers.get('x-fallback-attempts')).toBe('1');
    expect(res.headers.get('x-routing-mode')).toBe('auto');
    const body = (await res.json()) as ChatCompletionResponse;
    expect(body.model).toBe('groq/openai/gpt-oss-120b');
    expect(body._routed_via).toMatchObject({ provider: 'groq', fallback: true, auto: true });
    expect(body._routed_via!.attempts[0]).toMatchObject({ provider: 'gemini', errorClass: 'rate_limit', status: 429 });
    expect(calls.map((c) => c.provider)).toEqual(['gemini', 'groq']);
    expect(calls[0].auth).toBe('Bearer gm');
  });

  it('auto: 쿨다운 중인 모델은 다음 요청에서 뒤로 밀린다', async () => {
    let geminiFails = true;
    const { post, calls } = await start(BOTH, (p, m) =>
      p === 'gemini' && geminiFails ? { status: 503, body: {} } : completion('ok', m),
    );
    await post({ messages: msgs });
    geminiFails = false;
    calls.length = 0;
    const res = await post({ messages: msgs });
    expect(res.headers.get('x-routed-via')).toBe('groq/openai/gpt-oss-120b');
    expect(res.headers.get('x-fallback-attempts')).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('auto: 키가 하나뿐이면 그 제공사만 쓰고, 429면 같은 제공사의 다음 모델로 넘어간다', async () => {
    const { post, calls } = await start({ gemini: 'gm' }, (_p, m) =>
      m === 'gemini-3.8-flash' ? { status: 429, body: {} } : completion('ok', m),
    );
    const res = await post({ messages: msgs });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-routed-via')).toBe('gemini/gemini-3.5-flash-lite');
    expect(calls.every((c) => c.provider === 'gemini')).toBe(true);
  });

  it('auto: 서버 장애(5xx)면 같은 제공사의 다른 모델은 건너뛴다', async () => {
    const { post, calls } = await start(BOTH, () => ({ status: 500, body: {} }));
    const res = await post({ messages: msgs });
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error.attempts).toHaveLength(2);
    expect(calls.map((c) => c.provider)).toEqual(['gemini', 'groq']);
  });

  it('auto: 제공사 네 곳이 모두 있으면 앞의 세 곳이 실패해도 마지막 제공사까지 넘어간다', async () => {
    const all = { groq: 'gk', gemini: 'gm', cohere: 'ck', openrouter: 'ok' };
    const { post, calls } = await start(all, (p, m) => (p === 'openrouter' ? completion('ok', m) : { status: 503, body: {} }));
    const res = await post({ messages: msgs });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-routed-via')).toBe('openrouter/nvidia/nemotron-3-ultra-550b-a55b:free');
    expect(res.headers.get('x-fallback-attempts')).toBe('3');
    expect(calls.map((c) => c.provider)).toEqual(['gemini', 'groq', 'cohere', 'openrouter']);
    expect(calls[3].auth).toBe('Bearer ok');
  });

  it('직접 선택한 모델은 실패해도 전환하지 않는다', async () => {
    const { post, calls } = await start(BOTH, () => ({ status: 429, body: { error: { message: 'Rate limit reached' } } }));
    const res = await post({ model: 'groq/openai/gpt-oss-20b', messages: msgs });
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.error.message).toContain('Rate limit reached');
    expect(body.error.attempts).toHaveLength(1);
    expect(calls).toEqual([expect.objectContaining({ provider: 'groq', model: 'openai/gpt-oss-20b' })]);
  });

  it('키 문제를 400으로 알리는 제공사(Gemini)도 키 오류로 보고 전환한다', async () => {
    const { post, calls } = await start(BOTH, (p, m) =>
      p === 'gemini'
        ? { status: 400, body: [{ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }] }
        : completion('ok', m),
    );
    const res = await post({ messages: msgs });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-fallback-trail')).toBe('gemini/gemini-3.8-flash=auth');
    expect(calls.map((c) => c.provider)).toEqual(['gemini', 'groq']);
  });

  it('402(결제 필요, 예: Gemini 선불 크레딧 소진)면 다른 제공사로 전환하고 그 제공사를 길게 쉬게 한다', async () => {
    const { post, calls } = await start(BOTH, (p, m) =>
      p === 'gemini'
        ? { status: 402, body: { error: { code: 402, message: 'Your prepayment credits are depleted.' } } }
        : completion('ok', m),
    );
    const first = await post({ messages: msgs });
    expect(first.status).toBe(200);
    expect(first.headers.get('x-routed-via')).toBe('groq/openai/gpt-oss-120b');
    expect(first.headers.get('x-fallback-trail')).toBe('gemini/gemini-3.8-flash=billing');
    // 같은 제공사의 다른 Gemini 모델은 시도하지 않습니다.
    expect(calls.map((c) => c.provider)).toEqual(['gemini', 'groq']);

    // 다음 요청에서는 쉬고 있는 Gemini보다 Groq를 먼저 씁니다.
    calls.length = 0;
    const second = await post({ messages: msgs });
    expect(second.headers.get('x-fallback-attempts')).toBeNull();
    expect(calls[0].provider).toBe('groq');
  });

  it('계정 정지를 400으로 알리는 제공사(Groq)도 요청 오류가 아니라 정지로 보고 전환한다', async () => {
    const { post, calls } = await start(BOTH, (p, m) =>
      p === 'groq' ? { status: 400, body: { error: { message: 'Organization has been restricted. Please reach out to support.' } } } : completion('ok', m),
      { autoOrder: ['groq/openai/gpt-oss-120b', 'groq/openai/gpt-oss-20b', 'gemini/gemini-3.8-flash'] },
    );
    const res = await post({ messages: msgs });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-fallback-trail')).toBe('groq/openai/gpt-oss-120b=suspended');
    // 같은 계정의 다른 Groq 모델은 시도하지 않습니다.
    expect(calls.map((c) => c.provider)).toEqual(['groq', 'gemini']);
  });

  it('Google의 정지된 키(403 "has been suspended")도 정지로 본다', async () => {
    const { post } = await start(BOTH, (p, m) =>
      p === 'gemini'
        ? { status: 403, body: [{ error: { code: 403, message: "Permission denied: Consumer 'api_key:abc' has been suspended.", status: 'PERMISSION_DENIED' } }] }
        : completion('ok', m),
    );
    const res = await post({ messages: msgs });
    expect(res.headers.get('x-fallback-trail')).toBe('gemini/gemini-3.8-flash=suspended');
  });

  it('평범한 400은 "restricted" 같은 낱말이 있어도 정지로 보지 않는다', async () => {
    const { post, calls } = await start(BOTH, () => ({ status: 400, body: { error: { message: 'This parameter is restricted to a maximum of 4 values' } } }));
    const res = await post({ messages: msgs });
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  it('키 오류는 그 서비스의 모든 모델을 쉬게 해서, 다음 요청에서 같은 서비스의 다른 모델도 뒤로 밀린다', async () => {
    const { post, calls } = await start(BOTH, (p, m) => (p === 'gemini' ? { status: 401, body: { error: { message: 'bad key' } } } : completion('ok', m)), {
      // Gemini 두 모델이 Groq보다 앞에 오는 순서
      autoOrder: ['gemini/gemini-3.8-flash', 'gemini/gemini-3.5-flash-lite', 'groq/openai/gpt-oss-120b'],
    });
    await post({ messages: msgs });
    expect(calls.map((c) => c.model)).toEqual(['gemini-3.8-flash', 'openai/gpt-oss-120b']);
    calls.length = 0;
    const second = await post({ messages: msgs });
    expect(second.headers.get('x-fallback-attempts')).toBeNull();
    expect(calls.map((c) => c.model)).toEqual(['openai/gpt-oss-120b']);
  });

  it('한도 초과는 그 모델만 쉬게 해서, 다음 요청에서 같은 서비스의 다른 모델은 그대로 먼저 시도한다', async () => {
    const { post, calls } = await start({ gemini: 'gm' }, (_p, m) => (m === 'gemini-3.8-flash' ? { status: 429, body: {} } : completion('ok', m)));
    await post({ messages: msgs });
    calls.length = 0;
    await post({ messages: msgs });
    expect(calls.map((c) => c.model)).toEqual(['gemini-3.5-flash-lite']);
  });

  it('모두 한도에 걸리면 쉬는 중이라고 알리고, 서비스가 알려 준 가장 이른 시간을 Retry-After로 돌려준다', async () => {
    const { post } = await start(BOTH, (p) => ({ status: 429, body: { error: { message: 'quota' } }, headers: p === 'groq' ? { 'retry-after': '150' } : { 'retry-after': '600' } }));
    const res = await post({ messages: msgs });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('150');
    const body = await res.json();
    expect(body.error.message).toContain('서비스 2곳이 모두 한도에 걸려 쉬는 중');
    expect(body.error.message).toContain('약 3분 뒤에 Groq부터');
  });

  it('모두 한도에 걸렸는데 시간을 알려 준 곳이 없으면 시간을 지어내지 않는다', async () => {
    const { post } = await start(BOTH, () => ({ status: 429, body: {} }));
    const res = await post({ messages: msgs });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBeNull();
    expect((await res.json()).error.message).toContain('잠시 뒤에 다시 시도');
  });

  it('한도 초과와 장애가 섞여 있으면 쉬는 중 안내 대신 마지막 오류를 알려 준다', async () => {
    const { post } = await start(BOTH, (p) => (p === 'gemini' ? { status: 429, body: {}, headers: { 'retry-after': '20' } } : { status: 500, body: {} }));
    const res = await post({ messages: msgs });
    expect(res.headers.get('retry-after')).toBeNull();
    expect((await res.json()).error.message).toContain('연결 가능한 모든 제공사가 실패했습니다');
  });

  /** 생각하는 데 max_tokens를 다 써서 답이 빈 응답 */
  const cutOff = (m: string): Reply => ({
    status: 200,
    body: { id: 'x', object: 'chat.completion', created: 1, model: m, choices: [{ index: 0, message: { role: 'assistant', content: '' }, finish_reason: 'length' }] },
  });

  it('직접 고른 모델이 생각만 하다 끊기면(finish_reason=length) 장애가 아니라 400으로 알려 준다', async () => {
    const { post, calls } = await start(BOTH, (_p, m) => cutOff(m));
    const res = await post({ model: 'groq/openai/gpt-oss-20b', messages: msgs, max_tokens: 40 });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain('max_tokens');
    expect(calls).toHaveLength(1);
  });

  it('auto: 생각만 하다 끊긴 모델은 쉬게 하지 않고 다른 모델로 넘어가며, 같은 서비스의 다른 모델도 시도한다', async () => {
    const { post, calls } = await start({ groq: 'gk' }, (_p, m) => (m === 'openai/gpt-oss-120b' ? cutOff(m) : completion('ok', m)));
    const res = await post({ messages: msgs, max_tokens: 40 });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-fallback-trail')).toBe('groq/openai/gpt-oss-120b=no_answer');
    // 쉬게 하지 않았으므로 다음 요청에서도 같은 모델부터 시도합니다.
    calls.length = 0;
    await post({ messages: msgs });
    expect(calls[0].model).toBe('openai/gpt-oss-120b');
  });

  it('auto: 모든 모델이 생각만 하다 끊기면 400과 max_tokens 안내를 돌려준다', async () => {
    const { post, calls } = await start(BOTH, (_p, m) => cutOff(m));
    const res = await post({ messages: msgs, max_tokens: 40 });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain('max_tokens');
    expect(calls).toHaveLength(4);
  });

  it('auto: 질문이 너무 길다는 400은 그 모델만 건너뛰고 더 긴 글을 받는 모델로 넘어간다', async () => {
    const { post, calls } = await start(BOTH, (p, m) =>
      m === 'gemini-3.8-flash'
        ? { status: 400, body: { error: { message: "This model's maximum context length is 8192 tokens. However, your messages resulted in 10001 tokens." } } }
        : completion('ok', m),
    );
    const res = await post({ messages: msgs });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-fallback-trail')).toBe('gemini/gemini-3.8-flash=too_long');
    calls.length = 0;
    // 모델 탓이 아니므로 쉬게 하지 않습니다.
    await post({ messages: msgs });
    expect(calls[0].model).toBe('gemini-3.8-flash');
  });

  it('auto: Groq의 413(분당 토큰 한도보다 큰 요청)은 그 모델만 건너뛴다', async () => {
    const { post, calls } = await start({ groq: 'gk' }, (_p, m) =>
      m === 'openai/gpt-oss-120b'
        ? { status: 413, body: { error: { message: 'Request too large for model `openai/gpt-oss-120b` on tokens per minute (TPM): Limit 8000, Requested 12000' } } }
        : completion('ok', m),
    );
    const res = await post({ messages: msgs });
    expect(res.status).toBe(200);
    expect(calls.map((c) => c.model)).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
  });

  it('auto: 본문 크기(바이트) 제한 413은 그 서비스의 다른 모델도 건너뛴다', async () => {
    const { post, calls } = await start(BOTH, (p, m) => (p === 'gemini' ? { status: 413, body: { error: { message: 'Request body exceeds 4MB' } } } : completion('ok', m)), {
      autoOrder: ['gemini/gemini-3.8-flash', 'gemini/gemini-3.5-flash-lite', 'groq/openai/gpt-oss-120b'],
    });
    await post({ messages: msgs });
    expect(calls.map((c) => c.provider)).toEqual(['gemini', 'groq']);
  });

  it('모든 모델이 너무 길다고 하면 413과 줄여 달라는 안내를 돌려준다', async () => {
    const { post } = await start(BOTH, () => ({ status: 400, body: { error: { code: 'context_length_exceeded', message: 'context_length_exceeded' } } }));
    const res = await post({ messages: msgs });
    expect(res.status).toBe(413);
    expect((await res.json()).error.message).toContain('내용을 줄이거나');
  });

  it('"limit 8000 input tokens per minute"는 길이가 아니라 속도 한도이므로 너무 길다고 보지 않는다', async () => {
    const { post, calls } = await start(BOTH, () => ({ status: 400, body: { error: { message: 'limit 8000 input tokens per minute' } } }));
    const res = await post({ messages: msgs });
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  it('400은 요청 문제이므로 auto에서도 바로 돌려준다', async () => {
    const { post, calls } = await start(BOTH, () => ({ status: 400, body: { error: { message: 'bad' } } }));
    const res = await post({ messages: msgs });
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  it('키가 없으면 다시 보내도 소용없으므로 503이 아니라 400과 안내 메시지를 돌려준다', async () => {
    const { post } = await start({}, () => completion('x', 'x'));
    const res = await post({ messages: msgs });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('no_providers_configured');
  });

  it('키가 없는 제공사의 모델을 고르면 400, 없는 모델이면 404', async () => {
    const { post } = await start({ groq: 'gk' }, () => completion('x', 'x'));
    expect((await post({ model: 'gemini/gemini-3.8-flash', messages: msgs })).status).toBe(400);
    expect((await post({ model: 'nope/model', messages: msgs })).status).toBe(404);
  });

  it('스트리밍: 시작 전 실패는 전환하고, 헤더와 조각을 그대로 전달한다', async () => {
    const chunk = (t: string) => JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: t }, finish_reason: null }] });
    const { post } = await start(BOTH, (p) =>
      p === 'gemini' ? { status: 503, body: {} } : { status: 200, sse: [chunk('안녕'), chunk('하세요'), '[DONE]'] },
    );
    const res = await post({ messages: msgs, stream: true });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('x-routed-via')).toBe('groq/openai/gpt-oss-120b');
    expect(res.headers.get('x-fallback-attempts')).toBe('1');
    const text = await res.text();
    expect(text).toContain('"content":"안녕"');
    expect(text).toContain('"model":"groq/openai/gpt-oss-120b"');
    expect(text.trim().endsWith('data: [DONE]')).toBe(true);
  });

  it('Groq가 보낸 남은 사용량 헤더를 응답 헤더와 _routed_via.quota로 전달한다', async () => {
    const groqHeaders = {
      'x-ratelimit-limit-requests': '1000',
      'x-ratelimit-remaining-requests': '998',
      'x-ratelimit-reset-requests': '2m52.8s',
      'x-ratelimit-limit-tokens': '8000',
      'x-ratelimit-remaining-tokens': '6501',
      'x-ratelimit-reset-tokens': '11.2s',
    };
    const chunk = JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: null }] });
    const { post } = await start({ groq: 'gk' }, (_p, m, stream) =>
      stream ? { status: 200, sse: [chunk, '[DONE]'], headers: groqHeaders } : { ...completion('ok', m), headers: groqHeaders },
    );

    const res = await post({ messages: msgs });
    expect(res.headers.get('x-quota-requests-remaining')).toBe('998');
    expect(res.headers.get('x-quota-requests-limit')).toBe('1000');
    expect(res.headers.get('x-quota-tokens-remaining')).toBe('6501');
    expect(res.headers.get('x-quota-tokens-reset')).toBe('11.2s');
    const body = (await res.json()) as ChatCompletionResponse;
    expect(body._routed_via?.quota).toEqual({
      requestsLimit: 1000,
      requestsRemaining: 998,
      requestsReset: '2m52.8s',
      tokensLimit: 8000,
      tokensRemaining: 6501,
      tokensReset: '11.2s',
    });

    const streamed = await post({ messages: msgs, stream: true });
    expect(streamed.headers.get('x-quota-requests-remaining')).toBe('998');
    await streamed.text();
  });

  it('제공사가 사용량 헤더를 보내지 않으면(Gemini) 사용량 헤더를 붙이지 않는다', async () => {
    const { post } = await start({ gemini: 'gm' }, (_p, m) => completion('ok', m));
    const res = await post({ messages: msgs });
    expect(res.headers.get('x-quota-requests-remaining')).toBeNull();
    expect(((await res.json()) as ChatCompletionResponse)._routed_via?.quota).toBeUndefined();
  });

  it('잘못된 요청 본문은 400', async () => {
    const { post } = await start(BOTH, () => completion('x', 'x'));
    expect((await post({ messages: [] })).status).toBe(400);
  });

  it('APP_TOKEN이 설정되면 토큰 없는 요청을 막는다', async () => {
    const { post } = await start(BOTH, (_p, m) => completion('ok', m), { appToken: 'secret' });
    expect((await post({ messages: msgs })).status).toBe(401);
    expect((await post({ messages: msgs }, { authorization: 'Bearer secret' })).status).toBe(200);
  });
});

describe('스트리밍에서 생각만 한 답', () => {
  const piece = (delta: object, finish: string | null = null) =>
    JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] });
  const thinkOnly: Reply = { status: 200, sse: [piece({ reasoning: '음...' }), piece({ reasoning: '생각 중' }), piece({}, 'length'), '[DONE]'] };

  it('auto: 답 없이 생각만 하다 끝난 스트림은 다른 모델로 넘어간다', async () => {
    const { post, calls } = await start(BOTH, (p) => (p === 'gemini' ? thinkOnly : { status: 200, sse: [piece({ content: '안녕' }), '[DONE]'] }));
    const res = await post({ messages: msgs, stream: true });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-routed-via')).toBe('groq/openai/gpt-oss-120b');
    expect(res.headers.get('x-fallback-trail')).toBe('gemini/gemini-3.8-flash=no_answer');
    expect(await res.text()).toContain('안녕');
    expect(calls.map((c) => c.model)).toEqual(['gemini-3.8-flash', 'openai/gpt-oss-120b']);
  });

  it('생각하는 조각 뒤에 답이 오면 생각 조각도 빠짐없이 전달한다', async () => {
    const { post } = await start({ groq: 'gk' }, () => ({ status: 200, sse: [piece({ reasoning: '생각' }), piece({ content: '답' }), '[DONE]'] }));
    const text = await (await post({ messages: msgs, stream: true })).text();
    expect(text.indexOf('생각')).toBeGreaterThan(-1);
    expect(text.indexOf('답')).toBeGreaterThan(text.indexOf('생각'));
  });

  it('직접 고른 모델이 생각만 하다 끝나면 빈 답 대신 400과 max_tokens 안내를 돌려준다', async () => {
    const { post } = await start(BOTH, () => thinkOnly);
    const res = await post({ model: 'groq/openai/gpt-oss-20b', messages: msgs, stream: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain('max_tokens');
  });
});

describe('하루 한도와 쉬는 시간', () => {
  const daily = { status: 429, body: { error: { message: 'Quota exceeded for metric generate_content_free_tier_requests, limit: 20, per day' } } };

  it('하루 한도를 다 쓴 모델은 30초가 아니라 초기화 시각까지 쉬고, 언제 풀리는지 알려 준다', async () => {
    const { post } = await start({ gemini: 'gm' }, () => daily);
    const res = await post({ messages: msgs });
    expect(res.status).toBe(429);
    // 다음 자정까지이므로 1분에서 24시간 사이입니다.
    const wait = Number(res.headers.get('retry-after'));
    expect(wait).toBeGreaterThanOrEqual(60);
    expect(wait).toBeLessThanOrEqual(24 * 3600);
    expect((await res.json()).error.message).toContain('하루 한도가 초기화되는 시각');
  });

  it('Groq의 "Upgrade to Dev Tier today" 문구는 하루 한도로 보지 않는다', async () => {
    const { post } = await start({ groq: 'gk' }, () => ({
      status: 429,
      body: { error: { message: 'Rate limit reached on tokens per minute (TPM): Limit 8000. Need more tokens? Upgrade to Dev Tier today at https://console.groq.com' } },
    }));
    const res = await post({ messages: msgs });
    expect(res.headers.get('retry-after')).toBeNull();
    expect((await res.json()).error.message).toContain('잠시 뒤에 다시 시도');
  });

  it('모델 없음이 세 번 이어지면 10분이 아니라 하루 쉬게 하고, 그 사이 답을 받으면 다시 센다', () => {
    let now = 1_000_000;
    const cooldowns = new CooldownTracker(() => now);
    const registry = createRegistry({ port: 0, host: '127.0.0.1', apiKeys: { groq: 'gk' }, upstreamTimeoutMs: 1000 });
    const model = findModel('groq/openai/gpt-oss-120b')!;
    const plan = { auto: false, candidates: [model] };
    const fail = () => runWithFallback(plan, registry, cooldowns, async () => { throw new ProviderError('no such model', 'groq', model.upstreamId, 404); }, () => now).catch(() => undefined);
    return (async () => {
      await fail();
      expect(cooldowns.readyAt(model)).toBe(now + 10 * 60_000);
      await fail();
      await runWithFallback(plan, registry, cooldowns, async () => 'ok', () => now);
      await fail();
      await fail();
      expect(cooldowns.readyAt(model)).toBe(now + 10 * 60_000);
      await fail();
      expect(cooldowns.readyAt(model)).toBe(now + 24 * 60 * 60_000);
    })();
  });

  it('긴 쿨다운은 파일에 적어 서버를 다시 켜도 이어 가고, 짧은 쿨다운은 적지 않는다', () => {
    const file = path.join(os.tmpdir(), `qook-cooldowns-${process.pid}-${Date.now()}.json`);
    let now = 5_000_000;
    const first = new CooldownTracker(() => now, file);
    const gemini = findModel('gemini/gemini-3.8-flash')!;
    const groq = findModel('groq/openai/gpt-oss-120b')!;
    first.set(gemini, 24 * 60 * 60_000, 'provider');
    first.set(groq, 30_000);
    const second = new CooldownTracker(() => now, file);
    expect(second.isCooling(findModel('gemini/gemini-3.5-flash-lite')!)).toBe(true);
    expect(second.isCooling(groq)).toBe(false);
    // 시간이 지난 기록은 읽지 않습니다.
    now += 25 * 60 * 60_000;
    expect(new CooldownTracker(() => now, file).isCooling(gemini)).toBe(false);
    fs.rmSync(file, { force: true });
  });
});

describe('생각 깊이', () => {
  it('reasoning_effort는 그 값을 받는 모델(GPT-OSS)에만 넘기고, 다른 모델에는 넘기지 않는다', async () => {
    const { post, bodies } = await start(BOTH, (_p, m) => completion('ok', m));
    await post({ model: 'groq/openai/gpt-oss-120b', messages: msgs, reasoning_effort: 'low' });
    await post({ model: 'gemini/gemini-3.5-flash-lite', messages: msgs, reasoning_effort: 'low' });
    expect(bodies[0].reasoning_effort).toBe('low');
    expect('reasoning_effort' in bodies[1]).toBe(false);
  });

  it('모르는 값은 400', async () => {
    const { post } = await start(BOTH, (_p, m) => completion('ok', m));
    expect((await post({ messages: msgs, reasoning_effort: 'max' })).status).toBe(400);
  });
});

describe('자동 순서', () => {
  it('AUTO_ORDER가 없으면 catalog 순위대로, 빠른 Groq부터 시도한다', async () => {
    const all = { groq: 'gk', gemini: 'gm', cohere: 'ck', openrouter: 'ok' };
    const { post, calls, base } = await start(all, () => ({ status: 503, body: {} }), { autoOrder: undefined });
    await post({ messages: msgs });
    expect(calls.map((c) => c.provider + '/' + c.model)).toEqual([
      'groq/openai/gpt-oss-120b',
      'cohere/command-a-plus-05-2026',
      'gemini/gemini-3.5-flash-lite',
      'openrouter/nvidia/nemotron-3-ultra-550b-a55b:free',
    ]);
    const status = await (await fetch(base + '/api/status')).json();
    expect(status.autoChain[0]).toBe('groq/openai/gpt-oss-120b');
    expect(status.autoChain.at(-1)).toBe('gemini/gemini-3.8-flash');
  });

  it('AUTO_ORDER로 순서를 바꿀 수 있고, 모르는 모델 ID는 건너뛴다', async () => {
    const { post, calls } = await start(BOTH, (_p, m) => completion('ok', m), { autoOrder: ['nope/model', 'gemini/gemini-3.5-flash-lite', 'groq/openai/gpt-oss-20b'] });
    const res = await post({ messages: msgs });
    expect(res.headers.get('x-routed-via')).toBe('gemini/gemini-3.5-flash-lite');
    expect(calls).toHaveLength(1);
  });
});

describe('느린 제공사 건너뛰기', () => {
  const chunk = JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: null }] });
  const sse = { status: 200, sse: [chunk, '[DONE]'] };

  it('auto: 첫 조각이 제한 시간 안에 안 오면 다음 제공사로 넘어간다', async () => {
    const { post, calls } = await start(BOTH, (p) => (p === 'gemini' ? { ...sse, delayMs: 800 } : sse), { firstTokenTimeoutMs: 80 });
    const res = await post({ messages: msgs, stream: true });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-routed-via')).toBe('groq/openai/gpt-oss-120b');
    expect(res.headers.get('x-fallback-trail')).toBe('gemini/gemini-3.8-flash=timeout');
    expect(calls.map((c) => c.provider)).toEqual(['gemini', 'groq']);
    await res.text();
  });

  it('직접 고른 모델은 느려도 끝까지 기다린다', async () => {
    const { post } = await start(BOTH, () => ({ ...sse, delayMs: 250 }), { firstTokenTimeoutMs: 80 });
    const res = await post({ model: 'gemini/gemini-3.8-flash', messages: msgs, stream: true });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-routed-via')).toBe('gemini/gemini-3.8-flash');
    await res.text();
  });

  it('auto: 넘어갈 다른 제공사가 없으면 느려도 기다린다', async () => {
    const { post } = await start({ gemini: 'gm' }, () => ({ ...sse, delayMs: 250 }), { firstTokenTimeoutMs: 80 });
    const res = await post({ messages: msgs, stream: true });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-fallback-attempts')).toBeNull();
    await res.text();
  });
});

describe('GET /api/usage/check', () => {
  it('제공사 목록에서 사라진 모델을 알려 주고, 목록을 못 받은 제공사는 확인 실패로 표시한다', async () => {
    modelLists = { groq: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'], gemini: ['models/gemini-3.8-flash', 'models/gemini-3.5-flash-lite', 'models/gemini-3.6-flash'] };
    const { base } = await start({ groq: 'gk', gemini: 'gm', cohere: 'ck' }, (_p, m) => completion('ok', m));
    const body = await (await fetch(base + '/api/usage/check')).json();
    const by = Object.fromEntries(body.providers.map((p: { id: string }) => [p.id, p]));
    expect(by.groq).toMatchObject({ ok: true, missing: ['groq/qwen/qwen3.8-27b'] });
    expect(by.gemini).toMatchObject({ ok: true, missing: [] });
    expect(by.cohere.ok).toBe(false);
    expect(by.openrouter).toBeUndefined();
  });
});

describe('GET /api/usage', () => {
  it('보낸 요청 수, Groq의 마지막 남은 사용량, OpenRouter의 오늘 사용량을 돌려준다', async () => {
    const all = { groq: 'gk', gemini: 'gm', openrouter: 'ok' };
    const { base, post } = await start(all, (p, m) =>
      p === 'gemini' ? { status: 503, body: {} } : { ...completion('ok', m), headers: { 'x-ratelimit-limit-requests': '100', 'x-ratelimit-remaining-requests': '98' } },
    );
    await post({ messages: msgs });
    const body = await (await fetch(base + '/api/usage')).json();
    const by = Object.fromEntries(body.providers.map((p: { id: string }) => [p.id, p]));
    expect(by.gemini).toMatchObject({ configured: true, requestsOk: 0, requestsFailed: 1 });
    expect(by.groq).toMatchObject({ requestsOk: 1, requestsFailed: 0 });
    expect(by.groq.models[0]).toMatchObject({ id: 'groq/openai/gpt-oss-120b', quota: { requestsLimit: 100, requestsRemaining: 98 } });
    expect(by.openrouter.daily).toEqual({ used: 7, limit: 50, remaining: 43 });
    expect(by.cohere).toMatchObject({ configured: false, requestsOk: 0 });
  });

  it('APP_TOKEN이 설정되면 토큰 없이는 사용량을 볼 수 없다', async () => {
    const { base } = await start(BOTH, (_p, m) => completion('ok', m), { appToken: 'secret' });
    expect((await fetch(base + '/api/usage')).status).toBe(401);
    expect((await fetch(base + '/api/usage', { headers: { authorization: 'Bearer secret' } })).status).toBe(200);
  });
});

describe('GET /v1/models, /api/status', () => {
  it('키가 있는 제공사의 모델만 보여 주고, 키 값은 노출하지 않는다', async () => {
    const { base } = await start({ groq: 'gk-secret' }, () => completion('x', 'x'));
    const models = await (await fetch(`${base}/v1/models`)).json();
    const ids: string[] = models.data.map((m: { id: string }) => m.id);
    expect(ids).toContain('auto');
    expect(ids).toContain('groq/openai/gpt-oss-120b');
    expect(ids.some((id) => id.startsWith('gemini/'))).toBe(false);
    const statusText = await (await fetch(`${base}/api/status`)).text();
    expect(statusText).not.toContain('gk-secret');
    expect(JSON.parse(statusText).providers).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'groq', configured: true }), expect.objectContaining({ id: 'gemini', configured: false })]),
    );
  });
});

describe('사진이 있는 질문', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo=';
  const withImage = [{ role: 'user', content: [{ type: 'text', text: '무슨 색이야?' }, { type: 'image_url', image_url: { url: PNG } }] }];
  const ALL = { groq: 'gk', gemini: 'gm', cohere: 'ck', openrouter: 'ok' };

  it('auto: 사진을 읽는 모델만 후보로 삼고, 사진을 그대로 제공사에 넘긴다', async () => {
    const { post, calls } = await start(ALL, (_p, m) => completion('빨강', m), { autoOrder: undefined });
    const res = await post({ model: 'auto', messages: withImage });
    expect(res.status).toBe(200);
    // catalog 순서의 1번(Groq GPT-OSS)은 사진을 못 읽으므로 건너뛰고 2번(Cohere)이 답합니다.
    expect(res.headers.get('x-routed-via')).toBe('cohere/command-a-plus-05-2026');
    expect(res.headers.get('x-fallback-attempts')).toBeNull();
    expect(calls.map((c) => c.provider)).toEqual(['cohere']);
  });

  it('auto: 사진을 읽는 모델의 키가 없으면 400으로 이유를 알려 준다', async () => {
    const { post, calls } = await start({ openrouter: 'ok' }, (_p, m) => completion('x', m));
    const res = await post({ model: 'auto', messages: withImage });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('no_vision_candidates');
    expect(calls).toHaveLength(0);
  });

  it('사진을 못 읽는 모델을 직접 고르면 제공사를 부르지 않고 400', async () => {
    const { post, calls } = await start(ALL, (_p, m) => completion('x', m));
    const res = await post({ model: 'groq/openai/gpt-oss-120b', messages: withImage });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('model_cannot_read_images');
    expect(calls).toHaveLength(0);
  });

  it('인터넷 주소로 된 사진과 너무 많은 사진은 400', async () => {
    const { post } = await start(ALL, (_p, m) => completion('x', m));
    const remote = [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }] }];
    expect((await post({ messages: remote })).status).toBe(400);
    const many = [{ role: 'user', content: Array.from({ length: 9 }, () => ({ type: 'image_url', image_url: { url: PNG } })) }];
    expect((await post({ messages: many })).status).toBe(400);
  });
});

describe('POST /v1/audio/transcriptions', () => {
  const send = (base: string, headers: Record<string, string> = {}, query = '') =>
    fetch(`${base}/v1/audio/transcriptions${query}`, { method: 'POST', headers: { 'content-type': 'audio/webm;codecs=opus', ...headers }, body: new Uint8Array([1, 2, 3, 4]) });

  it('녹음을 Groq의 음성 인식 모델에 넘기고 글자만 돌려준다', async () => {
    const { base } = await start(BOTH, (_p, m) => completion('x', m));
    const res = await send(base, {}, '?language=ko');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: '안녕하세요' });
    expect(speechCalls).toEqual([{ model: 'whisper-large-v3-turbo', language: 'ko', fileName: 'recording.webm', size: 4 }]);
  });

  it('Groq 키가 없으면 503, 형식을 모르면 400, 한도를 넘으면 429', async () => {
    const noGroq = await start({ gemini: 'gm' }, (_p, m) => completion('x', m));
    expect((await send(noGroq.base)).status).toBe(503);
    const { base } = await start(BOTH, (_p, m) => completion('x', m));
    expect((await send(base, { 'content-type': 'audio/unknown' })).status).toBe(400);
    speechReply = { status: 429, body: { error: { message: 'Rate limit reached' } } };
    expect((await send(base)).status).toBe(429);
  });

  it('APP_TOKEN이 설정되면 토큰 없이는 쓸 수 없다', async () => {
    const { base } = await start(BOTH, (_p, m) => completion('x', m), { appToken: 'secret' });
    expect((await send(base)).status).toBe(401);
    expect((await send(base, { authorization: 'Bearer secret' })).status).toBe(200);
    expect(speechCalls).toHaveLength(1);
  });
});
