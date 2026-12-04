import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { PROVIDERS, type ProviderId } from '@qook/shared';

// .env는 저장소 루트에 둡니다 (server/src 또는 server/dist 기준 두 단계 위).
const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, '..', '..');
dotenv.config({ path: path.join(REPO_ROOT, '.env'), quiet: true });

export interface AppConfig {
  port: number;
  host: string;
  /** 설정되면 /v1 요청에 Bearer 토큰이 필요합니다. */
  appToken?: string;
  /** 제공사별 API 키. 비어 있으면 그 제공사는 쓰지 않습니다. */
  apiKeys: Partial<Record<ProviderId, string>>;
  upstreamTimeoutMs: number;
}

function clean(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v ? v : undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const apiKeys: Partial<Record<ProviderId, string>> = {};
  for (const p of Object.values(PROVIDERS)) {
    const key = clean(env[p.envKey]);
    if (key) apiKeys[p.id] = key;
  }
  return {
    // PORT는 개발 도구나 호스팅 환경이 웹 화면용으로 따로 쓰는 경우가 많아 API_PORT를 씁니다.
    port: Number(env.API_PORT) || 3001,
    host: clean(env.HOST) ?? '127.0.0.1',
    appToken: clean(env.APP_TOKEN),
    apiKeys,
    upstreamTimeoutMs: Number(env.UPSTREAM_TIMEOUT_MS) || 30_000,
  };
}
