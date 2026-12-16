// 답변 아래 노선도 배지 밑에 붙는 "남은 사용량" 한 줄입니다.
// Groq는 응답마다 하루 요청 수와 1분당 토큰 수를 알려 줍니다.
// Gemini는 알려 주지 않으므로 한도를 확인할 수 있는 페이지 링크를 대신 보여 줍니다.

import { PROVIDERS, type ProviderId, type QuotaInfo } from '@qook/shared';

const fmt = (n: number) => n.toLocaleString('ko-KR');

/** Groq의 '1m26.4s', '11.2s', '659ms' 같은 값을 '1분 26초'처럼 바꿉니다. */
export function formatReset(value: string | undefined): string | undefined {
  if (!value) return undefined;
  let ms = 0;
  let matched = false;
  for (const [, num, unit] of value.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    matched = true;
    const n = Number(num);
    ms += unit === 'h' ? n * 3_600_000 : unit === 'm' ? n * 60_000 : unit === 's' ? n * 1000 : n;
  }
  if (!matched) return undefined;
  const total = Math.ceil(ms / 1000);
  if (total < 60) return `${Math.max(total, 1)}초`;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
  return s > 0 ? `${m}분 ${s}초` : `${m}분`;
}

/** 남은 양이 한도의 10% 이하이면 눈에 띄게 표시합니다. */
function isLow(remaining?: number, limit?: number): boolean {
  return remaining !== undefined && limit !== undefined && limit > 0 && remaining / limit <= 0.1;
}

function Item({ label, remaining, limit, unit, reset }: { label: string; remaining?: number; limit?: number; unit: string; reset?: string }) {
  if (remaining === undefined) return null;
  const low = isLow(remaining, limit);
  const resetText = formatReset(reset);
  return (
    <span className={low ? 'font-semibold text-danger' : undefined}>
      {label} {fmt(remaining)}
      {limit !== undefined && <span className="text-muted"> / {fmt(limit)}</span>}
      {unit}
      {low && resetText && <span>, {resetText} 뒤 다시 채워짐</span>}
    </span>
  );
}

export function QuotaLine({ provider, quota }: { provider: ProviderId; quota?: QuotaInfo }) {
  const info = PROVIDERS[provider];
  if (!quota) {
    if (!info) return null;
    return (
      <p className="mt-1 text-[12px] text-muted">
        {info.name}에서는 남은 사용량을 응답에 알려 주지 않습니다.{' '}
        <a href={info.limitsUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-ink">
          한도 확인
        </a>
      </p>
    );
  }
  return (
    <p className="nums mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[12px] text-muted" aria-label={`${info?.name ?? provider} 남은 사용량`}>
      <Item label="오늘 남은 요청" remaining={quota.requestsRemaining} limit={quota.requestsLimit} unit="번" reset={quota.requestsReset} />
      <Item label="1분 동안 남은 토큰" remaining={quota.tokensRemaining} limit={quota.tokensLimit} unit="개" reset={quota.tokensReset} />
    </p>
  );
}
