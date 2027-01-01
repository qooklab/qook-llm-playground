// 서버와 클라이언트가 함께 쓰는 타입입니다.
// 요청·응답 모양은 OpenAI Chat Completions 형식을 따르고,
// 라우팅 정보(_routed_via)는 freellmapi의 응답 보고 방식을 참고했습니다.

export type ProviderId = 'groq' | 'gemini' | 'openrouter' | 'cohere';

export type ChatRole = 'system' | 'user' | 'assistant';

/** 메시지 내용의 한 조각. 사진은 화면에서 줄인 파일을 data: 주소로 담아 보냅니다. */
export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export interface ChatMessage {
  role: ChatRole;
  /** 글만 있으면 문자열, 사진이 있으면 조각 목록 */
  content: string | ContentPart[];
}

/** 메시지 중에 사진이 하나라도 있는지 */
export function hasImages(messages: ChatMessage[]): boolean {
  return messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url'));
}

/** 생각 깊이. 이 설정을 받는 모델(catalog의 reasoningEfforts)에만 넘기고, 다른 모델에서는 무시합니다. */
export type ReasoningEffort = 'low' | 'medium' | 'high';

export interface ChatCompletionRequest {
  /** 'auto'(또는 생략)이면 자동 선택, 아니면 '<제공사>/<모델 ID>' 형식 */
  model?: string;
  messages: ChatMessage[];
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
  reasoning_effort?: ReasoningEffort;
}

/** 실패한 시도 하나의 기록 */
export interface AttemptRecord {
  provider: ProviderId;
  model: string;
  /** 'rate_limit' | 'auth' | 'suspended' | 'billing' | 'server' | 'timeout' | 'network' | 'not_found' | 'too_long' | 'no_answer' | 'bad_request' | 'other' */
  errorClass: string;
  status?: number;
  message: string;
}

/**
 * 제공사가 응답 헤더로 알려 준 남은 사용량입니다 (Groq: x-ratelimit-* 헤더).
 * Groq 문서 기준으로 requests는 하루 요청 수, tokens는 1분당 토큰 수입니다.
 * 제공사가 알려 주지 않으면(Gemini) 비어 있습니다.
 */
export interface QuotaInfo {
  requestsLimit?: number;
  requestsRemaining?: number;
  /** 다시 채워질 때까지 남은 시간 (예: '1m26.4s') */
  requestsReset?: string;
  tokensLimit?: number;
  tokensRemaining?: number;
  tokensReset?: string;
}

/** 실제로 응답한 제공사·모델과 전환 여부 */
export interface RoutedVia {
  provider: ProviderId;
  /** 제공사 쪽 모델 ID (예: openai/gpt-oss-120b) */
  model: string;
  /** 우리 API의 공개 모델 ID (예: groq/openai/gpt-oss-120b) */
  publicId: string;
  /** 요청이 auto였는지 */
  auto: boolean;
  /** 다른 후보로 넘어간 적이 있는지 */
  fallback: boolean;
  /** 앞서 실패한 시도들 */
  attempts: AttemptRecord[];
  /** 응답한 모델의 남은 사용량 (제공사가 알려 줄 때만) */
  quota?: QuotaInfo;
}

export interface ChatCompletionResponse {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: { role: 'assistant'; content: string };
    finish_reason: string | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  _routed_via?: RoutedVia;
}

export interface ChatCompletionChunk {
  id: string;
  object: 'chat.completion.chunk';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: { role?: 'assistant'; content?: string };
    finish_reason: string | null;
  }>;
}

export interface ApiErrorBody {
  error: {
    message: string;
    type: string;
    code?: string;
    attempts?: AttemptRecord[];
  };
}

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  configured: boolean;
  keyUrl: string;
}

/** 제공사 하나의 사용량 (GET /api/usage) */
export interface ProviderUsage {
  id: ProviderId;
  configured: boolean;
  /** 서버를 켠 뒤 이 서버가 보낸 요청 수 */
  requestsOk: number;
  requestsFailed: number;
  /** 이번 달(YYYY-MM)에 이 서버가 보낸 요청 수. 파일에 저장해 서버를 다시 켜도 이어서 셉니다. */
  month: string;
  monthOk: number;
  monthFailed: number;
  /** 제공사에 바로 물어본 오늘 사용량 (OpenRouter 무료 모델) */
  daily?: { used: number; limit: number; remaining: number };
  /** 모델별로 마지막 응답에서 본 남은 사용량 (Groq) */
  models: Array<{ id: string; quota: QuotaInfo; seenAt: number }>;
  error?: string;
}

export interface UsageResponse {
  /** 서버를 켠 시각 (ms) */
  startedAt: number;
  providers: ProviderUsage[];
}

/** 제공사의 실제 모델 목록과 우리 목록을 견준 결과 (GET /api/usage/check) */
export interface ModelCheckResponse {
  checkedAt: number;
  providers: Array<{
    id: ProviderId;
    /** 확인에 성공했는지. 실패하면 error에 이유가 있습니다. */
    ok: boolean;
    /** 우리 목록에는 있는데 제공사 목록에 없는 모델의 공개 ID */
    missing: string[];
    error?: string;
  }>;
}

export interface StatusResponse {
  providers: ProviderStatus[];
  autoChain: string[];
  /** 서버가 녹음을 글자로 바꿔 줄 수 있는지 (Groq 키가 있을 때) */
  speech: boolean;
}

/** POST /v1/audio/transcriptions 응답 */
export interface TranscriptionResponse {
  text: string;
}
