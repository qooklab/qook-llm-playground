import type { ProviderId } from '@qook/shared';
import { isAccountSuspendedMessage, isRetryableMessage, isRetryableStatus } from '../lib/freellmapi-adapted.js';

/**
 * 제공사 호출이 실패했을 때 던지는 오류입니다.
 * freellmapi의 providerHttpError처럼 HTTP 상태와 Retry-After를 오류에 붙여서
 * 전환 루프가 메시지 문자열이 아니라 구조화된 값으로 판단하게 합니다.
 */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly provider: ProviderId,
    readonly model: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
    /** 'timeout' | 'network' | 'stream' 처럼 상태 코드가 없는 실패의 종류 */
    readonly kind?: 'timeout' | 'network' | 'stream' | 'empty',
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export type ErrorClass = 'rate_limit' | 'auth' | 'suspended' | 'billing' | 'server' | 'timeout' | 'network' | 'not_found' | 'bad_request' | 'other';

/**
 * 키 문제를 400으로 알려 주는 제공사가 있습니다 (Gemini: 400 "API key not valid").
 * freellmapi의 isKeyAuthError(server/src/lib/error-classify.ts)처럼 메시지로 한 번 더 판단합니다.
 */
const KEY_PROBLEM = /api[ _-]?key|invalid[ _-]?key|unauthenticated|unauthorized|permission denied/i;

export function classifyError(err: unknown): ErrorClass {
  if (err instanceof ProviderError) {
    const s = err.status;
    if (s === 429) return 'rate_limit';
    // 계정·키 정지는 403으로도, 400으로도 옵니다(Groq: 400 "Organization has been restricted").
    // 400을 요청 문제로 읽으면 자동 모드에서도 다른 서비스로 넘어가지 못하므로 먼저 가려냅니다.
    if (isAccountSuspendedMessage(s, err.message)) return 'suspended';
    if (s === 401 || s === 403) return 'auth';
    if (s === 400 && KEY_PROBLEM.test(err.message)) return 'auth';
    // 402: 결제 필요 (예: Gemini 선불 크레딧 소진). 원본 freellmapi도 402는 다른 후보로 넘기고 길게 쉬게 합니다.
    if (s === 402) return 'billing';
    if (s === 404 || s === 410) return 'not_found';
    if (s !== undefined && s >= 500) return 'server';
    if (s === 400 || s === 422) return 'bad_request';
    if (err.kind === 'timeout') return 'timeout';
    if (err.kind === 'network') return 'network';
    if (err.kind === 'stream' || err.kind === 'empty') return 'server';
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err);
  if (msg.includes('timeout') || msg.includes('aborted')) return 'timeout';
  if (msg.includes('fetch failed') || msg.includes('econn')) return 'network';
  return 'other';
}

/**
 * 자동 모드에서 다른 제공사로 넘어갈 만한 오류인지 판단합니다.
 * 키 문제(401·403)도 다른 제공사는 정상일 수 있으므로 넘어갑니다.
 */
export function shouldFailover(err: unknown): boolean {
  const cls = classifyError(err);
  if (cls === 'bad_request') return false;
  if (cls === 'auth' || cls === 'suspended' || cls === 'billing') return true;
  if (err instanceof ProviderError) {
    if (err.status !== undefined) return isRetryableStatus(err.status);
    if (err.kind) return true;
  }
  return isRetryableMessage(err instanceof Error ? err.message : String(err));
}

/** 쿨다운 길이. Retry-After가 있으면 그 값을 우선합니다. */
export function cooldownMsFor(err: unknown): number {
  const cls = classifyError(err);
  const hinted = err instanceof ProviderError ? err.retryAfterMs : undefined;
  switch (cls) {
    case 'rate_limit': return Math.max(hinted ?? 0, 30_000);
    case 'auth': return 5 * 60_000;
    // 결제·정지 문제는 사람이 고쳐야 풀리므로 하루 쉽니다 (서버를 다시 시작하면 초기화됩니다).
    // 1시간이면 풀릴 리 없는 키를 하루에 24번 다시 두드리게 됩니다 (원본 freellmapi도 하루).
    case 'billing':
    case 'suspended': return 24 * 60 * 60_000;
    case 'not_found': return 10 * 60_000;
    case 'server':
    case 'timeout':
    case 'network': return Math.max(hinted ?? 0, 15_000);
    default: return 0;
  }
}

/**
 * 쉬게 할 범위. 키·결제·정지는 그 서비스의 계정 문제라 모든 모델을 함께 쉬게 합니다.
 * (원본 freellmapi의 benchKeyAcrossPlatform과 같은 취지. 원본은 402를 모델 단위로 두지만,
 *  여기서 쓰는 Gemini·OpenRouter의 402는 계정 잔액 문제라 서비스 단위로 둡니다.)
 */
export function cooldownScopeFor(err: unknown): 'provider' | 'model' {
  const cls = classifyError(err);
  return cls === 'auth' || cls === 'suspended' || cls === 'billing' ? 'provider' : 'model';
}
