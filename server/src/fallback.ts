// 제공사 호출 → 실패 시 전환 루프입니다.
// freellmapi의 runFallbackLoop(server/src/lib/fallback-loop.ts)를 참고했습니다.
// 원본처럼 오류를 분류해서 넘어갈지 멈출지 정하고, 실패한 시도를 기록(trail)으로 남깁니다.
// 원본의 skipPlatforms/skipModels 구분을 그대로 따릅니다(아래 catch 블록 참고).

import { PROVIDERS, type AttemptRecord, type ModelInfo, type ProviderId, type RoutedVia } from '@qook/shared';
import {
  classifyError,
  cooldownMsFor,
  cooldownScopeFor,
  isDailyLimit,
  NOT_FOUND_LONG_COOLDOWN_MS,
  NOT_FOUND_STREAK,
  ProviderError,
  shouldFailover,
  skipsProvider,
} from './providers/errors.js';
import type { ProviderAdapter } from './providers/openai-compat.js';
import type { ProviderRegistry } from './providers/index.js';
import type { CooldownTracker, RoutePlan } from './router.js';

/** 시간 예산. 이 시간을 넘기면 남은 후보가 있어도 새로 시도하지 않습니다. */
const FALLBACK_TIME_BUDGET_MS = 45_000;

export class FallbackExhaustedError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly attempts: AttemptRecord[],
    readonly lastError: unknown,
    /** 제공사가 알려 준 "이만큼 뒤에 다시 오세요" (한도 초과일 때만) */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'FallbackExhaustedError';
  }
}

export interface FallbackResult<T> {
  value: T;
  routed: RoutedVia;
}

function toAttempt(model: ModelInfo, err: unknown): AttemptRecord {
  return {
    provider: model.provider,
    model: model.upstreamId,
    errorClass: classifyError(err),
    status: err instanceof ProviderError ? err.status : undefined,
    message: err instanceof Error ? err.message : String(err),
  };
}

/** 마지막 오류로 클라이언트에 돌려줄 상태 코드를 정합니다. */
function statusFor(err: unknown): number {
  const cls = classifyError(err);
  if (cls === 'rate_limit') return 429;
  if (cls === 'bad_request' || cls === 'no_answer') return 400;
  if (cls === 'too_long') return 413;
  if (cls === 'timeout') return 504;
  return 502;
}

/** '약 40초', '약 3분', '약 2시간'처럼 읽기 쉽게 바꿉니다. */
export function roughDuration(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return `약 ${seconds}초`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `약 ${minutes}분`;
  return `약 ${Math.ceil(minutes / 60)}시간`;
}

/** 한도 초과로 쉬는 서비스가 알려 준 가장 이른 복귀 시점 */
interface RetryHint {
  provider: ProviderId;
  ms: number;
  /** 서비스가 알려 준 시간이 아니라 하루 한도 초기화 시각으로 셈한 값 */
  daily: boolean;
}

/**
 * 모든 후보가 실패했을 때의 안내 문구입니다.
 * 전부 한도 초과라면 장애가 아니라 "쉬는 중"이므로 그렇게 말하고, 제공사가 알려 준 시간이 있으면 함께 알려 줍니다.
 * (freellmapi의 paused-keys 안내와 같은 취지. 우리가 어림한 30초 쿨다운은 사실이 아니라서 시간으로 말하지 않고,
 *  서비스가 알려 준 시간과 하루 한도 초기화 시각만 말합니다.)
 */
function exhaustedMessage(attempts: AttemptRecord[], hint: RetryHint | undefined): string {
  if (attempts.length === 0) return '시도할 수 있는 후보가 없습니다.';
  if (attempts.every((a) => a.errorClass === 'rate_limit')) {
    const count = new Set(attempts.map((a) => a.provider)).size;
    const head = count > 1 ? `쓸 수 있는 서비스 ${count}곳이 모두 한도에 걸려 쉬는 중입니다.` : '쓸 수 있는 서비스가 한도에 걸려 쉬는 중입니다.';
    const tail = hint
      ? `${roughDuration(hint.ms)} 뒤에 ${PROVIDERS[hint.provider].name}부터 다시 쓸 수 있습니다(${hint.daily ? '하루 한도가 초기화되는 시각' : '서비스가 알려 준 시간'}).`
      : '잠시 뒤에 다시 시도해 주세요. 다른 서비스의 키를 더 넣으면 덜 막힙니다.';
    return `${head} ${tail}`;
  }
  if (attempts.every((a) => a.errorClass === 'too_long')) {
    return '질문이 너무 길거나 사진이 너무 커서 받을 수 있는 모델이 없습니다. 내용을 줄이거나 새 대화에서 다시 물어보세요.';
  }
  return `연결 가능한 모든 제공사가 실패했습니다. 마지막 오류: ${attempts[attempts.length - 1].message}`;
}

export async function runWithFallback<T>(
  plan: RoutePlan,
  registry: ProviderRegistry,
  cooldowns: CooldownTracker,
  /** hasNext: 이 후보가 실패했을 때 넘어갈 다른 제공사가 남아 있는지 */
  call: (provider: ProviderAdapter, model: ModelInfo, ctx: { hasNext: boolean }) => Promise<T>,
  now: () => number = Date.now,
): Promise<FallbackResult<T>> {
  const started = now();
  const attempts: AttemptRecord[] = [];
  const skippedProviders = new Set<ProviderId>();
  let lastError: unknown;
  let hint: RetryHint | undefined;

  for (const [index, model] of plan.candidates.entries()) {
    if (skippedProviders.has(model.provider)) continue;
    if (attempts.length > 0 && now() - started > FALLBACK_TIME_BUDGET_MS) break;

    const provider = registry.get(model.provider);
    if (!provider) continue;

    try {
      const hasNext =
        plan.auto &&
        plan.candidates
          .slice(index + 1)
          .some((c) => c.provider !== model.provider && !skippedProviders.has(c.provider) && registry.has(c.provider));
      const value = await call(provider, model, { hasNext });
      cooldowns.noteSuccess(model);
      return {
        value,
        routed: {
          provider: model.provider,
          model: model.upstreamId,
          publicId: model.id,
          auto: plan.auto,
          fallback: attempts.length > 0,
          attempts,
        },
      };
    } catch (err) {
      lastError = err;
      attempts.push(toAttempt(model, err));
      // 키·결제·정지는 그 서비스의 모든 모델을, 그 밖에는 실패한 모델만 쉬게 합니다.
      const cls = classifyError(err);
      let cooldownMs = cooldownMsFor(err, now());
      // '모델 없음'이 연달아 나면 목록에서 사라진 모델이므로 10분이 아니라 하루 쉬게 합니다.
      if (cls === 'not_found' && cooldowns.noteNotFound(model) >= NOT_FOUND_STREAK) cooldownMs = NOT_FOUND_LONG_COOLDOWN_MS;
      cooldowns.set(model, cooldownMs, cooldownScopeFor(err));
      // 언제 풀리는지 아는 경우: 서비스가 Retry-After로 알려 줬거나, 하루 한도라 초기화 시각을 아는 경우.
      const stated = err instanceof ProviderError && cls === 'rate_limit' ? err.retryAfterMs : undefined;
      const daily = stated === undefined && isDailyLimit(err);
      const retryAfterMs = stated ?? (daily ? cooldownMs : undefined);
      if (retryAfterMs !== undefined && (!hint || retryAfterMs < hint.ms)) hint = { provider: model.provider, ms: retryAfterMs, daily };

      // 직접 선택은 넘어가지 않습니다. 요청 자체의 문제(400 등)도 다른 후보로 넘기지 않습니다.
      if (!plan.auto || !shouldFailover(err)) {
        throw new FallbackExhaustedError(
          err instanceof Error ? err.message : String(err),
          statusFor(err),
          attempts,
          err,
          retryAfterMs,
        );
      }
      // 제공사 단위 문제(키, 서버 장애, 타임아웃, 네트워크)는 같은 제공사의 다른 모델도 실패할 가능성이 커서
      // 그 제공사를 통째로 건너뜁니다. 모델 단위 문제(429 한도, 404, 글이 너무 김)는 그 모델만 건너뜁니다.
      // 자동 체인은 제공사가 번갈아 나오도록 정렬되어 있으므로 어느 경우든 다음 시도는 보통 다른 제공사입니다.
      if (skipsProvider(err)) skippedProviders.add(model.provider);
    }
  }

  // 한 곳이라도 한도 초과가 아니면, 한도가 풀려도 될지 알 수 없으므로 시간을 알려 주지 않습니다.
  const allLimited = attempts.length > 0 && attempts.every((a) => a.errorClass === 'rate_limit');
  if (!allLimited) hint = undefined;
  throw new FallbackExhaustedError(exhaustedMessage(attempts, hint), lastError ? statusFor(lastError) : 503, attempts, lastError, hint?.ms);
}
