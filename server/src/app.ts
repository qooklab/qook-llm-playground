import fs from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { AppConfig } from './env.js';
import { createRegistry, type ProviderRegistry } from './providers/index.js';
import type { FetchLike } from './providers/openai-compat.js';
import { CooldownTracker } from './router.js';
import { chatRouter, errorBody } from './routes/chat.js';
import { modelsRouter, statusRouter } from './routes/models.js';
import { usageRouter } from './routes/usage.js';
import { UsageTracker } from './usage.js';

export interface AppDeps {
  fetch?: FetchLike;
  /** 빌드된 웹 화면(client/dist) 위치. 있으면 같은 서버에서 제공합니다. */
  clientDist?: string;
  /** 이번 달 요청 수를 저장할 파일 */
  usageFile?: string;
}

export interface AppHandle {
  app: express.Express;
  registry: ProviderRegistry;
  cooldowns: CooldownTracker;
  usage: UsageTracker;
}

function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createApp(config: AppConfig, deps: AppDeps = {}): AppHandle {
  const registry = createRegistry(config, deps.fetch);
  const cooldowns = new CooldownTracker();
  const usage = new UsageTracker(Date.now, deps.usageFile);
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // (선택) APP_TOKEN이 있으면 /v1에 Bearer 인증을 요구합니다.
  const requireToken = (req: Request, res: Response, next: NextFunction) => {
    if (!config.appToken) return next();
    const header = req.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (token && tokenMatches(token, config.appToken)) return next();
    res.status(401).json(errorBody('APP_TOKEN이 필요합니다. Authorization: Bearer <토큰> 헤더를 보내세요.', 'authentication_error', 'invalid_app_token'));
  };

  app.use('/v1', requireToken, chatRouter(registry, cooldowns, usage, { firstTokenTimeoutMs: config.firstTokenTimeoutMs, autoOrder: config.autoOrder }), modelsRouter(registry));
  // 사용량은 내 계정 정보이므로 토큰이 있어야 볼 수 있습니다.
  app.use('/api/usage', requireToken, usageRouter(config, registry, usage, deps.fetch));
  app.use('/api', statusRouter(registry, Boolean(config.appToken), config.autoOrder));

  app.use('/v1', (_req, res) => {
    res.status(404).json(errorBody('없는 경로입니다. POST /v1/chat/completions 또는 GET /v1/models를 쓰세요.', 'invalid_request_error', 'not_found'));
  });

  if (deps.clientDist && fs.existsSync(path.join(deps.clientDist, 'index.html'))) {
    app.use(express.static(deps.clientDist));
    app.get(/^(?!\/(v1|api)\/).*/, (_req, res) => {
      res.sendFile(path.join(deps.clientDist!, 'index.html'));
    });
  }

  // JSON 파싱 실패 등
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number })?.status;
    if (status === 400) {
      res.status(400).json(errorBody('요청 본문이 올바른 JSON이 아닙니다.', 'invalid_request_error'));
      return;
    }
    console.error('[server] 처리하지 못한 오류', err);
    res.status(500).json(errorBody('서버 내부 오류가 발생했습니다.', 'server_error'));
  });

  return { app, registry, cooldowns, usage };
}
