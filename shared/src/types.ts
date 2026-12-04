// 서버와 클라이언트가 함께 쓰는 타입입니다.
// 요청·응답 모양은 OpenAI Chat Completions 형식을 따르고,
// 라우팅 정보(_routed_via)는 freellmapi의 응답 보고 방식을 참고했습니다.

export type ProviderId = 'groq' | 'gemini';

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ChatCompletionRequest {
  /** 'auto'(또는 생략)이면 자동 선택, 아니면 '<제공사>/<모델 ID>' 형식 */
  model?: string;
  messages: ChatMessage[];
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
}

/** 실패한 시도 하나의 기록 */
export interface AttemptRecord {
  provider: ProviderId;
  model: string;
  /** 'rate_limit' | 'server' | 'timeout' | 'network' | 'auth' | 'bad_request' | 'other' */
  errorClass: string;
  status?: number;
  message: string;
}

/** 실제로 응답한 제공사·모델과 전환 여부 */
export interface RoutedVia {
  provider: ProviderId;
  /** 제공사 쪽 모델 ID (예: llama-3.3-70b-versatile) */
  model: string;
  /** 우리 API의 공개 모델 ID (예: groq/llama-3.3-70b-versatile) */
  publicId: string;
  /** 요청이 auto였는지 */
  auto: boolean;
  /** 다른 후보로 넘어간 적이 있는지 */
  fallback: boolean;
  /** 앞서 실패한 시도들 */
  attempts: AttemptRecord[];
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

export interface StatusResponse {
  providers: ProviderStatus[];
  autoChain: string[];
}
