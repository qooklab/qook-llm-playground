// 제공사와 모델 목록입니다. 모델을 바꾸거나 추가할 때는 이 파일만 고치면 됩니다.
//
// 모델 ID는 2026-12-05에 공식 문서에서 확인했습니다.
//   Groq:   https://console.groq.com/docs/models  (프로덕션 모델만 사용)
//   Gemini: https://ai.google.dev/gemini-api/docs/models (무료 등급이 있는 안정판만 사용)
//   Cohere: https://docs.cohere.com/docs/models
//   OpenRouter: https://openrouter.ai/models?max_price=0
// 사진 입력 문서 (2026-12-18 확인):
//   Cohere: https://docs.cohere.com/docs/image-inputs
//   Groq:   https://console.groq.com/docs/vision
//   Gemini: https://ai.google.dev/gemini-api/docs/image-understanding
// 생각 깊이(reasoning_effort) 문서 (2027-01-01 확인):
//   Groq:   https://console.groq.com/docs/reasoning  (GPT-OSS 20B와 120B만 low, medium, high를 받음)
//   Gemini, OpenRouter, Cohere는 모델마다 받는 값이 달라 아직 넘기지 않습니다.
// 무료 한도는 계정마다 다르며 문서에 표로 나오지 않습니다. 콘솔에서 확인하세요.
//   Groq:   https://console.groq.com/settings/limits
//   Gemini: https://aistudio.google.com/rate-limit

import type { ProviderId, ReasoningEffort } from './types.js';

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  /** OpenAI 호환 base URL (끝의 / 없이) */
  baseUrl: string;
  envKey: string;
  keyUrl: string;
  limitsUrl: string;
  /** 모델 안내 화면에 보여 주는 한 줄 소개 */
  about: string;
  /** 무료 한도 설명. 확인한 날짜를 함께 적습니다. */
  freeLimit: string;
  /** 한 달 요청 한도. 제공사가 남은 횟수를 알려 주지 않을 때 이 앱이 센 값과 견줍니다. */
  monthlyLimit?: number;
}

export interface ModelInfo {
  /** 우리 API에서 쓰는 ID: '<제공사>/<제공사 모델 ID>' */
  id: string;
  provider: ProviderId;
  /** 제공사에 보내는 모델 ID */
  upstreamId: string;
  label: string;
  note: string;
  /** 자동 모드 순서. 작을수록 먼저 시도합니다. 없으면 자동 모드에 쓰지 않습니다. */
  autoPriority?: number;
  /** 모델을 만든 곳 */
  maker: string;
  /** 한 번에 읽을 수 있는 글 길이(토큰). 문서에서 확인한 경우에만 적습니다. */
  contextWindow?: number;
  /** 답하기 전에 속으로 생각하는 모델. 생각에 쓴 토큰도 한도에서 빠집니다. */
  thinking?: boolean;
  /** 요청의 reasoning_effort로 생각 깊이를 고를 수 있는 모델이면, 받는 값의 목록 */
  reasoningEfforts?: ReasoningEffort[];
  /** 사진을 읽을 수 있는 모델 */
  vision?: boolean;
  /** 사진을 보낼 때 max_tokens를 안 정했으면 이 값을 씁니다 (제공사 한도 때문에 필요한 모델만). */
  visionMaxTokens?: number;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  groq: {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    envKey: 'GROQ_API_KEY',
    keyUrl: 'https://console.groq.com/keys',
    limitsUrl: 'https://console.groq.com/settings/limits',
    about: '자체 칩으로 공개 모델을 아주 빠르게 돌려 주는 곳입니다. 답변마다 남은 사용량을 알려 줍니다.',
    freeLimit: '모델마다 따로 셉니다. 2026-12-17에 본 값은 하루 100회, 1분에 8,000토큰이었고 예고 없이 바뀝니다.',
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    envKey: 'GEMINI_API_KEY',
    keyUrl: 'https://aistudio.google.com/apikey',
    limitsUrl: 'https://aistudio.google.com/rate-limit',
    about: 'Google이 직접 만든 모델입니다. 한국어 품질이 좋습니다.',
    freeLimit: '결제를 연결하지 않은 프로젝트의 키에만 무료 한도가 적용됩니다. 숫자는 AI Studio에서만 볼 수 있고, 일일 한도는 태평양 시간 자정에 초기화됩니다.',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    envKey: 'OPENROUTER_API_KEY',
    keyUrl: 'https://openrouter.ai/settings/keys',
    limitsUrl: 'https://openrouter.ai/docs/api-reference/limits',
    about: '여러 회사의 모델을 키 하나로 쓰게 해 주는 중개 서비스입니다. 이름이 :free로 끝나는 모델만 무료입니다.',
    freeLimit: '무료 모델을 모두 합쳐 1분에 20회, 하루 50회입니다(2026-12-17 문서). 인기 모델은 모든 사용자가 함께 쓰는 한도 때문에 잠깐씩 막힐 수 있습니다.',
  },
  cohere: {
    id: 'cohere',
    name: 'Cohere',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    envKey: 'COHERE_API_KEY',
    keyUrl: 'https://dashboard.cohere.com/api-keys',
    limitsUrl: 'https://docs.cohere.com/docs/rate-limits',
    monthlyLimit: 1000,
    about: '캐나다 회사가 직접 만든 Command 모델입니다. 문서 요약과 정리에 강합니다.',
    freeLimit: '체험(trial) 키로 한 달 1,000회, 1분에 20회입니다(2026-12-17 문서). 남은 횟수는 응답으로 알려 주지 않습니다.',
  },
};

interface ModelExtra {
  autoPriority?: number;
  maker: string;
  contextWindow?: number;
  thinking?: boolean;
  reasoningEfforts?: ReasoningEffort[];
  vision?: boolean;
  visionMaxTokens?: number;
}

function model(provider: ProviderId, upstreamId: string, label: string, note: string, extra: ModelExtra): ModelInfo {
  return { id: `${provider}/${upstreamId}`, provider, upstreamId, label, note, ...extra };
}

// Groq의 Llama 모델(llama-3.3-70b-versatile 등)은 문서에 프로덕션으로 나오지만 가격이 "ContactSales"이고,
// 일반 무료 계정의 GET /models에는 나오지 않습니다(호출하면 404). 그래서 넣지 않았습니다. (2026-12-05 확인)
// 자동 순서는 답이 빨리 시작되는 순서입니다. 2026-12-17에 실제 키로 재 보니 첫 글자까지
// Groq와 Cohere는 1~3초, Gemini 3.5 Flash-Lite는 4~5초, Gemini 3.8 Flash는 15~24초가 걸렸습니다.
// 느린 Gemini 3.8 Flash는 맨 뒤에 두어, 앞의 서비스가 모두 막혔을 때만 끝까지 기다려 씁니다.
// 순서를 바꾸려면 여기 숫자를 고치거나 서버 환경변수 AUTO_ORDER를 쓰세요.
//
// vision(사진 읽기)은 2026-12-18에 실제 키로 빨간 사진을 보내 색을 맞히는지 확인했습니다.
//   읽음: Cohere Command A+(0.6초), Groq Qwen 3.8(0.5초), Gemini 3.5 Flash-Lite(7초), Gemini 3.8 Flash(35초)
//   못 읽음: Groq GPT-OSS 두 모델, Cohere Command A, OpenRouter Nemotron 3 Ultra와 GLM 5.3
//   확인 못 함: Gemini 3.6 Flash(60초 넘게 답 없음, 문서상 지원), OpenRouter Gemma 4(혼잡으로 429, OpenRouter 목록상 지원)
// 사진이 있는 질문의 자동 순서는 아래 자동 순서에서 vision 모델만 남긴 것입니다.
export const MODELS: ModelInfo[] = [
  model('gemini', 'gemini-3.8-flash', 'Gemini 3.8 Flash', '한국어 품질이 좋지만 무료 등급에서는 답이 늦게 시작됨', { autoPriority: 6, maker: 'Google', vision: true }),
  model('groq', 'openai/gpt-oss-120b', 'GPT-OSS 120B', 'OpenAI가 공개한 대형 모델. 추론과 정리를 잘함', {
    autoPriority: 1,
    maker: 'OpenAI',
    contextWindow: 131_072,
    thinking: true,
    reasoningEfforts: ['low', 'medium', 'high'],
  }),
  model('gemini', 'gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite', '가볍고 빠른 Gemini', { autoPriority: 3, maker: 'Google', vision: true }),
  model('groq', 'openai/gpt-oss-20b', 'GPT-OSS 20B', 'OpenAI가 공개한 소형 모델. 빠르지만 복잡한 문제에는 약함', {
    autoPriority: 4,
    maker: 'OpenAI',
    contextWindow: 131_072,
    thinking: true,
    reasoningEfforts: ['low', 'medium', 'high'],
  }),
  model('gemini', 'gemini-3.6-flash', 'Gemini 3.6 Flash', '이전 세대 Flash', { maker: 'Google', vision: true }),
  model('groq', 'qwen/qwen3.8-27b', 'Qwen 3.8 27B (미리보기)', '여러 언어에 강한 모델. 미리보기라 예고 없이 사라질 수 있음', {
    maker: 'Alibaba',
    contextWindow: 131_072,
    vision: true,
    // 무료 계정은 이 모델의 출력이 1분에 1,000토큰이라, 값을 안 정하면 사진 질문이 429로 거절됩니다.
    visionMaxTokens: 800,
  }),
  // Cohere 체험 키: 월 1,000회, 분당 20회 (https://docs.cohere.com/docs/rate-limits, 2026-12-17 확인)
  model('cohere', 'command-a-plus-05-2026', 'Command A+', 'Cohere의 최신 범용 모델. 짧고 정확하게 답하는 편', {
    autoPriority: 2,
    maker: 'Cohere',
    contextWindow: 128_000,
    vision: true,
  }),
  model('cohere', 'command-a-03-2025', 'Command A', 'Cohere의 이전 범용 모델. 설명을 길게 붙이는 편', { maker: 'Cohere', contextWindow: 256_000 }),
  // OpenRouter 무료 모델(:free): 분당 20회, 하루 50회 (https://openrouter.ai/docs/api-reference/limits, 2026-12-17 확인)
  // 모델 ID는 GET https://openrouter.ai/api/v1/models 응답으로 확인했습니다. 무료 모델은 자주 바뀝니다.
  // 2026-12-17에 실제 키로 호출해 보니 Gemma는 "temporarily rate-limited upstream"(모든 사용자가 함께 쓰는 한도)으로
  // 자주 막혀서, 자동 모드에는 안정적으로 답한 Nemotron을 넣었습니다.
  model('openrouter', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'Nemotron 3 Ultra', 'NVIDIA의 대형 모델. 무료 모델 중 안정적으로 응답함', {
    autoPriority: 5,
    maker: 'NVIDIA',
    contextWindow: 1_000_000,
  }),
  model('openrouter', 'z-ai/glm-5.3:free', 'GLM 5.3', 'Z.ai(중국)의 대형 모델. 아주 긴 글을 읽을 수 있음', {
    maker: 'Z.ai',
    contextWindow: 1_048_576,
    thinking: true,
  }),
  model('openrouter', 'google/gemma-4-31b-it:free', 'Gemma 4 31B', 'Google이 공개한 모델. 여러 언어에 강하지만 혼잡할 때 자주 막힘', {
    maker: 'Google',
    contextWindow: 262_144,
    vision: true,
  }),
];

/**
 * 녹음을 글자로 바꾸는 모델 (Groq의 OpenAI 호환 /audio/transcriptions).
 * 2026-12-18에 실제 키의 GET /models에서 확인했습니다. https://console.groq.com/docs/speech-to-text
 */
export const SPEECH_MODEL = {
  provider: 'groq' as ProviderId,
  upstreamId: 'whisper-large-v3-turbo',
  label: 'Whisper Large v3 Turbo',
};

export const AUTO_MODEL_ID = 'auto';

export function isAutoModel(modelId: string | undefined | null): boolean {
  return !modelId || modelId === AUTO_MODEL_ID;
}

/** 자동 모드에서 시도할 순서 */
export function autoChain(): ModelInfo[] {
  return MODELS.filter((m) => m.autoPriority !== undefined).sort((a, b) => a.autoPriority! - b.autoPriority!);
}

/** 화면 표시용 이름. 모델 이름에 제공사 이름이 이미 들어 있으면 반복하지 않습니다 (예: 'Gemini 3.8 Flash'). */
export function modelDisplayName(m: ModelInfo): string {
  const provider = PROVIDERS[m.provider].name;
  const brand = provider.split(' ').pop()!;
  return m.label.startsWith(brand) ? m.label : `${provider} ${m.label}`;
}

/**
 * 공개 ID로 모델을 찾습니다. 제공사 접두어 없이 제공사 모델 ID만 줘도
 * 목록에서 하나로 정해지면 찾아 줍니다 (예: 'gemini-3.8-flash').
 */
export function findModel(modelId: string): ModelInfo | undefined {
  return MODELS.find((m) => m.id === modelId) ?? MODELS.find((m) => m.upstreamId === modelId);
}
