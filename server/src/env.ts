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
  /** 자동 모드에서 답의 첫 조각을 이 시간 안에 못 받으면 다음 제공사로 넘어갑니다. */
  firstTokenTimeoutMs?: number;
  /** 자동 모드 순서를 직접 정할 때 쓰는 공개 모델 ID 목록. 없으면 catalog의 순위를 따릅니다. */
  autoOrder?: string[];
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
    firstTokenTimeoutMs: Number(env.FIRST_TOKEN_TIMEOUT_MS) || 12_000,
    autoOrder: clean(env.AUTO_ORDER)
      ?.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * 내 컴퓨터 밖에서 접속할 수 있게 열었는데(HOST=0.0.0.0 등) APP_TOKEN이 없으면
 * 주소를 아는 누구나 내 API 키로 AI를 쓸 수 있습니다. 그런 설정이면 오류 메시지를 돌려줍니다.
 */
export function exposureProblem(config: AppConfig): string | undefined {
  if (LOOPBACK_HOSTS.has(config.host) || config.appToken) return undefined;
  return (
    `외부에 공개하는 설정(HOST=${config.host})에는 APP_TOKEN이 꼭 필요합니다. ` +
    '토큰 없이 공개하면 주소를 아는 누구나 내 API 키를 쓸 수 있습니다. ' +
    '.env(또는 호스팅 서비스의 환경변수)에 APP_TOKEN을 넣거나, HOST를 127.0.0.1로 되돌리세요.'
  );
}
