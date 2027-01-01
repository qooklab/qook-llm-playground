// 서버의 /v1/chat/completions를 호출하고, 응답 헤더에서 라우팅 정보를 읽습니다.
// freellmapi의 PlaygroundPage(streamChat, readChatStream)처럼 X-Routed-Via와
// X-Fallback-* 헤더를 읽어 "누가 답했고, 전환했는지"를 화면에 넘깁니다.

import { findModel, type AttemptRecord, type ChatMessage, type ProviderId, type QuotaInfo, type ModelCheckResponse, type StatusResponse, type UsageResponse , type ReasoningEffort } from '@qook/shared';

const TOKEN_KEY = 'qook.appToken';

export function getAppToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setAppToken(token: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* 저장할 수 없는 환경이면 무시 */
  }
}

export type Status = StatusResponse & { authRequired: boolean };

export async function fetchStatus(): Promise<Status> {
  const res = await fetch('/api/status');
  if (!res.ok) throw new Error(`서버 상태를 불러오지 못했습니다 (${res.status})`);
  return res.json();
}

/** 제공사별 사용량을 불러옵니다. 접속 토큰이 설정된 서버에서는 토큰이 필요합니다. */
export async function fetchUsage(): Promise<UsageResponse> {
  const token = getAppToken();
  let res: Response;
  try {
    res = await fetch('/api/usage', { headers: token ? { authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new Error('서버에 연결하지 못했습니다. 서버가 켜져 있는지 확인하세요.');
  }
  if (res.status === 401) throw new Error('사용량을 보려면 화면 위쪽 "접속 토큰" 칸에 서버의 APP_TOKEN 값을 넣어 주세요.');
  if (!res.ok) throw new Error(`사용량을 불러오지 못했습니다 (${res.status})`);
  return res.json();
}

/** 우리 모델 목록이 각 제공사의 실제 목록에 아직 있는지 점검한 결과를 불러옵니다. */
export async function fetchModelCheck(): Promise<ModelCheckResponse> {
  const token = getAppToken();
  const res = await fetch('/api/usage/check', { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error(`모델 목록을 점검하지 못했습니다 (${res.status})`);
  return res.json();
}

/** 화면에 보여 줄 라우팅 정보 */
export interface RouteInfo {
  publicId: string;
  provider: ProviderId;
  model: string;
  auto: boolean;
  /** 앞서 실패한 시도: 'gemini/gemini-3.8-flash=rate_limit' 형태를 풀어 둔 것 */
  failed: Array<{ publicId: string; provider: ProviderId; errorClass: string }>;
  /** 응답한 모델의 남은 사용량. 제공사가 알려 주지 않으면 없음 */
  quota?: QuotaInfo;
}

function parseQuota(res: Response): QuotaInfo | undefined {
  const num = (name: string) => {
    const v = res.headers.get(name);
    return v === null ? undefined : Number(v);
  };
  const quota: QuotaInfo = {
    requestsLimit: num('x-quota-requests-limit'),
    requestsRemaining: num('x-quota-requests-remaining'),
    requestsReset: res.headers.get('x-quota-requests-reset') ?? undefined,
    tokensLimit: num('x-quota-tokens-limit'),
    tokensRemaining: num('x-quota-tokens-remaining'),
    tokensReset: res.headers.get('x-quota-tokens-reset') ?? undefined,
  };
  return Object.values(quota).some((v) => v !== undefined) ? quota : undefined;
}

function parseRoute(res: Response): RouteInfo | null {
  const via = res.headers.get('x-routed-via');
  if (!via) return null;
  const model = findModel(via);
  const trail = res.headers.get('x-fallback-trail') ?? '';
  const failed = trail
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const eq = entry.lastIndexOf('=');
      const publicId = eq >= 0 ? entry.slice(0, eq) : entry;
      return {
        publicId,
        provider: publicId.split('/')[0] as ProviderId,
        errorClass: eq >= 0 ? entry.slice(eq + 1) : 'other',
      };
    });
  return {
    publicId: via,
    provider: (model?.provider ?? via.split('/')[0]) as ProviderId,
    model: model?.upstreamId ?? via.split('/').slice(1).join('/'),
    auto: res.headers.get('x-routing-mode') === 'auto',
    failed,
    quota: parseQuota(res),
  };
}

export class ChatError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly attempts: AttemptRecord[] = [],
  ) {
    super(message);
    this.name = 'ChatError';
  }
}

export interface StreamResult {
  text: string;
  route: RouteInfo | null;
  elapsedMs: number;
  /** 보낸 뒤 답의 첫 글자가 올 때까지 걸린 시간 */
  firstTokenMs?: number;
}

/**
 * 스트리밍으로 채팅을 요청합니다. 조각이 올 때마다 onDelta가 호출됩니다.
 * 실패하면 ChatError를 던집니다.
 */
export async function streamChat(
  model: string,
  messages: ChatMessage[],
  handlers: { onRoute?: (route: RouteInfo | null) => void; onDelta: (fullText: string) => void },
  signal?: AbortSignal,
  /** reasoningEffort: 생각 깊이. 이 설정을 받는 모델에만 서버가 넘깁니다. */
  options: { reasoningEffort?: ReasoningEffort } = {},
): Promise<StreamResult> {
  const started = performance.now();
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = getAppToken();
  if (token) headers.authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch('/v1/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, messages, stream: true, reasoning_effort: options.reasoningEffort }),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ChatError('서버에 연결하지 못했습니다. 서버가 켜져 있는지 확인하세요.', 0);
  }

  if (!res.ok) {
    let message = `요청이 실패했습니다 (${res.status})`;
    let attempts: AttemptRecord[] = [];
    try {
      const body = await res.json();
      if (body?.error?.message) message = body.error.message;
      if (Array.isArray(body?.error?.attempts)) attempts = body.error.attempts;
    } catch {
      /* JSON이 아니면 기본 메시지 사용 */
    }
    if (res.status === 401) {
      message = token
        ? '접속 토큰이 맞지 않습니다. 화면 위쪽 "접속 토큰" 칸의 값을 서버의 APP_TOKEN과 똑같이 넣어 주세요.'
        : '이 서버는 접속 토큰이 필요합니다. 화면 위쪽 "접속 토큰" 칸에 서버의 APP_TOKEN 값을 넣어 주세요.';
    }
    throw new ChatError(message, res.status, attempts);
  }

  const route = parseRoute(res);
  handlers.onRoute?.(route);

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let firstTokenMs: number | undefined;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const event = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      for (const line of event.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        let parsed: { choices?: Array<{ delta?: { content?: string } }>; error?: { message?: string } };
        try {
          parsed = JSON.parse(data);
        } catch {
          continue;
        }
        if (parsed.error) throw new ChatError(parsed.error.message ?? '응답 도중 오류가 났습니다.', 502);
        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta) {
          firstTokenMs ??= performance.now() - started;
          text += delta;
          handlers.onDelta(text);
        }
      }
    }
  }
  return { text, route, elapsedMs: performance.now() - started, firstTokenMs };
}

/** 녹음을 서버로 보내 글자로 바꿉니다. 실패하면 화면에 보여 줄 문장을 담은 Error를 던집니다. */
export async function transcribe(audio: Blob): Promise<string> {
  const token = getAppToken();
  let res: Response;
  try {
    res = await fetch('/v1/audio/transcriptions?language=ko', {
      method: 'POST',
      headers: { 'content-type': audio.type || 'audio/webm', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: audio,
    });
  } catch {
    throw new Error('서버에 연결하지 못했습니다. 서버가 켜져 있는지 확인하세요.');
  }
  if (res.status === 401) throw new Error('음성 인식을 쓰려면 화면 위쪽 "접속 토큰" 칸에 서버의 APP_TOKEN 값을 넣어 주세요.');
  const body = (await res.json().catch(() => null)) as { text?: string; error?: { message?: string } } | null;
  if (!res.ok) throw new Error(body?.error?.message ?? `녹음을 글자로 바꾸지 못했습니다 (${res.status})`);
  return (body?.text ?? '').trim();
}

export const ERROR_CLASS_LABEL: Record<string, string> = {
  rate_limit: '한도 초과',
  auth: '키 오류',
  suspended: '계정 정지',
  billing: '결제 필요',
  server: '제공사 장애',
  timeout: '시간 초과',
  network: '연결 실패',
  not_found: '모델 없음',
  too_long: '너무 긺',
  no_answer: '답 없음',
  bad_request: '요청 오류',
  other: '오류',
};
