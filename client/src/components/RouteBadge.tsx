// 답변 아래에 붙는 "노선도" 배지입니다.
// 실패한 제공사는 빈 역(취소선)으로, 실제로 답한 제공사는 채워진 역으로 그리고
// 그 사이에 '환승' 표시를 넣어 전환 여부를 한눈에 보이게 합니다.

import { findModel, modelDisplayName, type ProviderId } from '@qook/shared';
import { ERROR_CLASS_LABEL, type RouteInfo } from '../lib/api';
import { providerColor } from '../lib/providers';
import { QuotaLine } from './QuotaLine';

function Station({ provider, publicId, failed, note }: { provider: ProviderId; publicId: string; failed?: boolean; note?: string }) {
  const color = providerColor(provider);
  const found = findModel(publicId);
  const label = found ? modelDisplayName(found) : publicId;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        aria-hidden
        className="inline-block size-[13px] shrink-0 rounded-full border-[3px]"
        style={{ borderColor: color, background: failed ? 'var(--paper)' : color }}
      />
      <span className={failed ? 'text-muted line-through decoration-1' : 'font-semibold'}>
        {label}
      </span>
      {note && <span className="text-muted">({note})</span>}
    </span>
  );
}

interface BadgeProps {
  route: RouteInfo;
  elapsedMs?: number;
  /** 남은 사용량 줄을 보일지. 대화가 길어질 때는 마지막 답변에만 보여 줍니다. */
  showQuota?: boolean;
}

export function RouteBadge({ route, elapsedMs, showQuota = true }: BadgeProps) {
  return (
    <div className="mt-3">
      <RouteLine route={route} elapsedMs={elapsedMs} />
      {showQuota && <QuotaLine provider={route.provider} quota={route.quota} />}
    </div>
  );
}

function RouteLine({ route, elapsedMs }: { route: RouteInfo; elapsedMs?: number }) {
  const switched = route.failed.length > 0;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-snug" aria-label="응답한 모델 정보">
      {route.failed.map((f, i) => (
        <span key={`${f.publicId}-${i}`} className="inline-flex items-center gap-2">
          <Station provider={f.provider} publicId={f.publicId} failed note={ERROR_CLASS_LABEL[f.errorClass] ?? f.errorClass} />
          {/* 갈아탄 뒤의 선은 다음 역(서비스)의 색입니다. 노선도(RouteMap)와 같은 규칙입니다. */}
          <span className="inline-flex items-center gap-1 text-muted" aria-label="다른 서비스로 갈아탐">
            <span aria-hidden className="inline-block h-[3px] w-3 bg-line" />
            <span className="rounded-full border border-control px-1.5 text-[11px] font-semibold text-ink">환승</span>
            <span
              aria-hidden
              className="inline-block h-[3px] w-5"
              style={{ background: providerColor(route.failed[i + 1]?.provider ?? route.provider) }}
            />
          </span>
        </span>
      ))}
      <Station provider={route.provider} publicId={route.publicId} />
      <span className="text-muted">
        {route.auto ? (switched ? `자동 선택, ${route.failed.length}회 전환` : '자동 선택, 전환 없음') : '직접 선택'}
        {elapsedMs !== undefined && `, ${(elapsedMs / 1000).toFixed(1)}초`}
      </span>
      <code className="font-mono text-[12px] text-muted">{route.model}</code>
    </div>
  );
}
