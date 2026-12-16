// 제공사 호출 → 실패 시 전환 루프입니다.
// freellmapi의 runFallbackLoop(server/src/lib/fallback-loop.ts)를 참고했습니다.
// 원본처럼 오류를 분류해서 넘어갈지 멈출지 정하고, 실패한 시도를 기록(trail)으로 남깁니다.
// 원본의 skipPlatforms/skipModels 구분을 그대로 따릅니다(아래 catch 블록 참고).

import type { AttemptRecord, ModelInfo, ProviderId, RoutedVia } from '@qook/shared';
import { classifyError, cooldownMsFor, ProviderError, shouldFailover } from './providers/errors.js';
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
  if (cls === 'bad_request') return 400;
  if (cls === 'timeout') return 504;
  return 502;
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
      cooldowns.set(model, cooldownMsFor(err));

      // 직접 선택은 넘어가지 않습니다. 요청 자체의 문제(400 등)도 다른 후보로 넘기지 않습니다.
      if (!plan.auto || !shouldFailover(err)) {
        throw new FallbackExhaustedError(
          err instanceof Error ? err.message : String(err),
          statusFor(err),
          attempts,
          err,
        );
      }
      // 제공사 단위 문제(키, 서버 장애, 타임아웃, 네트워크)는 같은 제공사의 다른 모델도 실패할 가능성이 커서
      // 그 제공사를 통째로 건너뜁니다. 모델 단위 문제(429 한도, 404)는 그 모델만 건너뜁니다.
      // 자동 체인은 제공사가 번갈아 나오도록 정렬되어 있으므로 어느 경우든 다음 시도는 보통 다른 제공사입니다.
      const cls = classifyError(err);
      if (cls !== 'rate_limit' && cls !== 'not_found') skippedProviders.add(model.provider);
    }
  }

  const summary = attempts.length
    ? `연결 가능한 모든 제공사가 실패했습니다. 마지막 오류: ${attempts[attempts.length - 1].message}`
    : '시도할 수 있는 후보가 없습니다.';
  throw new FallbackExhaustedError(summary, lastError ? statusFor(lastError) : 503, attempts, lastError);
}
