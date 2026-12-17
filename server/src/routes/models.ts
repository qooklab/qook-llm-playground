import { Router } from 'express';
import { AUTO_MODEL_ID, MODELS, PROVIDERS, SPEECH_MODEL, type StatusResponse } from '@qook/shared';
import { resolveAutoChain } from '../router.js';
import type { ProviderRegistry } from '../providers/index.js';

/** GET /v1/models — OpenAI 형식의 모델 목록 (키가 설정된 제공사의 모델만) */
export function modelsRouter(registry: ProviderRegistry): Router {
  const router = Router();
  router.get('/models', (_req, res) => {
    const created = Math.floor(Date.now() / 1000);
    const data = [
      { id: AUTO_MODEL_ID, object: 'model', created, owned_by: 'qook' },
      ...MODELS.filter((m) => registry.has(m.provider)).map((m) => ({
        id: m.id,
        object: 'model',
        created,
        owned_by: m.provider,
      })),
    ];
    res.json({ object: 'list', data });
  });
  return router;
}

/** GET /api/status — 웹 화면용. 어떤 제공사가 설정되었는지만 알려 주고 키 값은 절대 보내지 않습니다. */
export function statusRouter(registry: ProviderRegistry, authRequired: boolean, autoOrder?: string[]): Router {
  const router = Router();
  router.get('/status', (_req, res) => {
    const body: StatusResponse & { authRequired: boolean } = {
      providers: Object.values(PROVIDERS).map((p) => ({
        id: p.id,
        name: p.name,
        configured: registry.has(p.id),
        keyUrl: p.keyUrl,
      })),
      autoChain: resolveAutoChain(autoOrder)
        .filter((m) => registry.has(m.provider))
        .map((m) => m.id),
      speech: registry.has(SPEECH_MODEL.provider),
      authRequired,
    };
    res.json(body);
  });
  return router;
}
