// GET /api/usage — 모델 안내 화면에 보여 줄 제공사별 사용량입니다.
// OpenRouter는 키 정보 API(GET /key)로 오늘 무료 모델을 몇 번 썼는지 바로 물어볼 수 있습니다.
// 이 조회는 무료 한도를 쓰지 않습니다. 너무 자주 묻지 않도록 20초 동안 결과를 기억합니다.

import { Router } from 'express';
import { MODELS, PROVIDERS, type ModelCheckResponse, type UsageResponse } from '@qook/shared';
import type { AppConfig } from '../env.js';
import type { ProviderRegistry } from '../providers/index.js';
import type { FetchLike } from '../providers/openai-compat.js';
import type { UsageTracker } from '../usage.js';

type Daily = { used: number; limit: number; remaining: number };
const CACHE_MS = 20_000;
const CHECK_CACHE_MS = 10 * 60_000;

export function usageRouter(config: AppConfig, registry: ProviderRegistry, tracker: UsageTracker, fetchImpl: FetchLike = fetch): Router {
  const router = Router();
  let cached: { at: number; daily?: Daily; error?: string } | undefined;

  async function openRouterDaily(): Promise<{ daily?: Daily; error?: string }> {
    const key = config.apiKeys.openrouter;
    if (!key) return {};
    if (cached && Date.now() - cached.at < CACHE_MS) return cached;
    let result: { daily?: Daily; error?: string };
    try {
      const res = await fetchImpl(`${PROVIDERS.openrouter.baseUrl}/key`, {
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        result = { error: `OpenRouter 사용량을 불러오지 못했습니다 (${res.status})` };
      } else {
        const d = ((await res.json()) as { data?: { free_model_daily_requests?: Partial<Daily> } }).data?.free_model_daily_requests;
        result =
          d && typeof d.limit === 'number' && typeof d.remaining === 'number'
            ? { daily: { used: d.used ?? d.limit - d.remaining, limit: d.limit, remaining: d.remaining } }
            : { error: 'OpenRouter가 무료 모델 사용량을 알려 주지 않았습니다.' };
      }
    } catch {
      result = { error: 'OpenRouter 사용량을 불러오지 못했습니다 (연결 실패)' };
    }
    cached = { at: Date.now(), ...result };
    return result;
  }

  router.get('/', async (_req, res) => {
    const providers = tracker.snapshot((id) => registry.has(id));
    const or = providers.find((p) => p.id === 'openrouter');
    if (or?.configured) Object.assign(or, await openRouterDaily());
    const body: UsageResponse = { startedAt: tracker.startedAt, providers };
    res.setHeader('Cache-Control', 'no-store');
    res.json(body);
  });

  // GET /api/usage/check — 우리 모델 목록이 각 제공사의 실제 목록(GET /models)에 아직 있는지 견줍니다.
  // 제공사가 모델을 없애거나 이름을 바꾸면 여기서 먼저 드러납니다. 무료 한도는 쓰지 않습니다.
  let checkCache: ModelCheckResponse | undefined;
  router.get('/check', async (_req, res) => {
    if (!checkCache || Date.now() - checkCache.checkedAt > CHECK_CACHE_MS) {
      const providers = await Promise.all(
        Object.values(PROVIDERS)
          .filter((p) => registry.has(p.id))
          .map(async (p): Promise<ModelCheckResponse['providers'][number]> => {
            try {
              const r = await fetchImpl(`${p.baseUrl}/models`, {
                headers: { authorization: `Bearer ${config.apiKeys[p.id]}` },
                signal: AbortSignal.timeout(10_000),
              });
              if (!r.ok) return { id: p.id, ok: false, missing: [], error: `모델 목록을 불러오지 못했습니다 (${r.status})` };
              const data = ((await r.json()) as { data?: Array<{ id?: string }> }).data;
              if (!Array.isArray(data)) return { id: p.id, ok: false, missing: [], error: '모델 목록 형식을 알 수 없습니다.' };
              // Gemini는 'models/gemini-...' 처럼 접두어를 붙여 돌려줍니다.
              const available = new Set(data.map((m) => String(m.id ?? '').replace(/^models\//, '')));
              const missing = MODELS.filter((m) => m.provider === p.id && !available.has(m.upstreamId)).map((m) => m.id);
              return { id: p.id, ok: true, missing };
            } catch {
              return { id: p.id, ok: false, missing: [], error: '모델 목록을 불러오지 못했습니다 (연결 실패)' };
            }
          }),
      );
      checkCache = { checkedAt: Date.now(), providers };
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(checkCache);
  });

  return router;
}
