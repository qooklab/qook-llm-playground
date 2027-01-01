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
  /** 글자가 잘못되어 쓰지 않기로 한 키의 설명 (서버를 켤 때 보여 줍니다) */
  keyProblems?: string[];
}

/**
 * 키에 HTTP 헤더로 보낼 수 없는 글자가 있으면 그 설명을 돌려줍니다.
 * 화면에서 줄여 보여 준 키를 복사하면 끝에 "…"가 붙고, 한글 입력 상태에서 붙여 넣으면 한글이 섞입니다.
 * 그대로 보내면 요청을 만드는 단계에서 실패해 "연결 실패"로만 보입니다.
 * (freellmapi의 apiKeyAsciiError(server/src/providers/google.ts)와 같은 검사. 키 값은 메시지에 넣지 않습니다.)
 */
export function apiKeyCharProblem(apiKey: string): string | undefined {
  let index = 0;
  for (const char of apiKey) {
    const code = char.codePointAt(0)!;
    if (code < 0x20 || code > 0x7e) {
      const kind = code > 0x7e ? '영문·숫자·기호가 아닌 글자' : '보이지 않는 제어 글자';
      return `${index + 1}번째 자리에 ${kind}(U+${code.toString(16).toUpperCase().padStart(4, '0')})가 있습니다`;
    }
    index += 1;
  }
  return undefined;
}

function clean(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v ? v : undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const apiKeys: Partial<Record<ProviderId, string>> = {};
  const keyProblems: string[] = [];
  for (const p of Object.values(PROVIDERS)) {
    const key = clean(env[p.envKey]);
    if (!key) continue;
    const problem = apiKeyCharProblem(key);
    if (problem) {
      keyProblems.push(`${p.envKey}: ${problem}. 키를 처음부터 끝까지 다시 복사해 넣으세요. 이 서비스는 쓰지 않습니다.`);
      continue;
    }
    apiKeys[p.id] = key;
  }
  return {
    // PORT는 개발 도구나 호스팅 환경이 웹 화면용으로 따로 쓰는 경우가 많아 API_PORT를 씁니다.
    port: Number(env.API_PORT) || 3001,
    host: clean(env.HOST) ?? '127.0.0.1',
    appToken: clean(env.APP_TOKEN),
    apiKeys,
    keyProblems,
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
