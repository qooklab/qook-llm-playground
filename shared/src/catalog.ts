// 제공사와 모델 목록입니다. 모델을 바꾸거나 추가할 때는 이 파일만 고치면 됩니다.
//
// 모델 ID는 2026-12-05에 공식 문서에서 확인했습니다.
//   Groq:   https://console.groq.com/docs/models  (프로덕션 모델만 사용)
//   Gemini: https://ai.google.dev/gemini-api/docs/models (무료 등급이 있는 안정판만 사용)
// 무료 한도는 계정마다 다르며 문서에 표로 나오지 않습니다. 콘솔에서 확인하세요.
//   Groq:   https://console.groq.com/settings/limits
//   Gemini: https://aistudio.google.com/rate-limit

import type { ProviderId } from './types.js';

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  /** OpenAI 호환 base URL (끝의 / 없이) */
  baseUrl: string;
  envKey: string;
  keyUrl: string;
  limitsUrl: string;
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
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  groq: {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    envKey: 'GROQ_API_KEY',
    keyUrl: 'https://console.groq.com/keys',
    limitsUrl: 'https://console.groq.com/settings/limits',
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    envKey: 'GEMINI_API_KEY',
    keyUrl: 'https://aistudio.google.com/apikey',
    limitsUrl: 'https://aistudio.google.com/rate-limit',
  },
};

function model(provider: ProviderId, upstreamId: string, label: string, note: string, autoPriority?: number): ModelInfo {
  return { id: `${provider}/${upstreamId}`, provider, upstreamId, label, note, autoPriority };
}

// Groq의 Llama 모델(llama-3.3-70b-versatile 등)은 문서에 프로덕션으로 나오지만 가격이 "ContactSales"이고,
// 일반 무료 계정의 GET /models에는 나오지 않습니다(호출하면 404). 그래서 넣지 않았습니다. (2026-12-05 확인)
export const MODELS: ModelInfo[] = [
  model('gemini', 'gemini-3.8-flash', 'Gemini 3.8 Flash', '한국어 품질이 좋은 기본 모델', 1),
  model('groq', 'openai/gpt-oss-120b', 'GPT-OSS 120B', 'OpenAI 공개 가중치 대형 모델', 2),
  model('gemini', 'gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite', '가볍고 빠른 Gemini', 3),
  model('groq', 'openai/gpt-oss-20b', 'GPT-OSS 20B', 'OpenAI 공개 가중치 소형 모델', 4),
  model('gemini', 'gemini-3.6-flash', 'Gemini 3.6 Flash', '이전 세대 Flash'),
  model('groq', 'qwen/qwen3.8-27b', 'Qwen 3.8 27B (미리보기)', '다국어에 강한 모델. 미리보기라 예고 없이 사라질 수 있음'),
];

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
