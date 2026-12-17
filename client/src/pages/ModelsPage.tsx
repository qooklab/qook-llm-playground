// 모델 안내 화면: 제공사와 모델 설명, 무료 한도, 지금 남은 사용량을 한곳에 모아 보여 줍니다.

import { useCallback, useEffect, useState } from 'react';
import { findModel, MODELS, modelDisplayName, PROVIDERS, type ModelCheckResponse, type ProviderInfo, type ProviderUsage, type UsageResponse } from '@qook/shared';
import { formatReset } from '../components/QuotaLine';
import { RouteMap } from '../components/RouteMap';
import { fetchModelCheck, fetchUsage, type Status } from '../lib/api';
import { providerColor } from '../lib/providers';

const fmt = (n: number) => n.toLocaleString('ko-KR');

function ago(ms: number): string {
  const min = Math.floor((Date.now() - ms) / 60_000);
  if (min < 1) return '방금';
  if (min < 60) return `${min}분 전`;
  return `${Math.floor(min / 60)}시간 전`;
}

/** 남은 양 막대. 남은 양이 10% 이하면 경고색으로 바뀝니다. */
function Meter({ label, remaining, limit, unit, color, extra }: { label: string; remaining: number; limit: number; unit: string; color: string; extra?: string }) {
  const ratio = limit > 0 ? Math.max(0, Math.min(1, remaining / limit)) : 0;
  const low = ratio <= 0.1;
  return (
    <div className="text-[14px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span>{label}</span>
        <span className={low ? 'font-semibold text-danger' : undefined}>
          {fmt(remaining)}
          <span className="text-muted"> / {fmt(limit)}</span>
          {unit} 남음
          {extra && <span className="text-muted">, {extra}</span>}
        </span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={remaining}
        className="mt-1 h-2 overflow-hidden rounded-full bg-line"
      >
        <div className="h-full rounded-full" style={{ width: `${ratio * 100}%`, background: low ? 'var(--danger)' : color }} />
      </div>
    </div>
  );
}

function UsageBlock({ info, usage, error }: { info: ProviderInfo; usage?: ProviderUsage; error?: string | null }) {
  const color = providerColor(info.id);
  if (error) return <p className="text-[14px] text-danger">{error}</p>;
  if (!usage) return <p className="text-[14px] text-muted">사용량을 불러오는 중입니다.</p>;
  if (!usage.configured) {
    return (
      <p className="text-[14px] text-muted">
        키가 없어서 쓰지 않는 중입니다.{' '}
        <a href={info.keyUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-ink">
          키 발급
        </a>
      </p>
    );
  }
  const hasLive = Boolean(usage.daily) || usage.models.length > 0 || info.monthlyLimit !== undefined;
  return (
    <div className="space-y-3">
      {usage.daily && (
        <Meter label="오늘 무료 모델 요청" remaining={usage.daily.remaining} limit={usage.daily.limit} unit="번" color={color} extra="지금 조회한 값" />
      )}
      {info.monthlyLimit !== undefined && (
        <Meter
          label="이번 달 요청"
          remaining={Math.max(0, info.monthlyLimit - usage.monthOk)}
          limit={info.monthlyLimit}
          unit="번"
          color={color}
          extra="이 앱에서 센 어림값"
        />
      )}
      {usage.error && <p className="text-[14px] text-danger">{usage.error}</p>}
      {usage.models.map((m) => {
        const model = findModel(m.id);
        const name = model?.label ?? m.id;
        const q = m.quota;
        return (
          <div key={m.id} className="space-y-2">
            {q.requestsRemaining !== undefined && q.requestsLimit !== undefined && (
              <Meter label={`${name}, 오늘 요청`} remaining={q.requestsRemaining} limit={q.requestsLimit} unit="번" color={color} extra={`${ago(m.seenAt)}에 본 값`} />
            )}
            {q.tokensRemaining !== undefined && q.tokensLimit !== undefined && (
              <Meter
                label={`${name}, 1분 동안 토큰`}
                remaining={q.tokensRemaining}
                limit={q.tokensLimit}
                unit="개"
                color={color}
                extra={formatReset(q.tokensReset) ? `${formatReset(q.tokensReset)} 뒤 다시 채워짐` : undefined}
              />
            )}
          </div>
        );
      })}
      {!hasLive && (
        <p className="text-[14px] text-muted">
          {info.id === 'groq' ? (
            '모델을 한 번 쓰면 남은 사용량이 여기에 표시됩니다.'
          ) : (
            <>
              {info.name}에서는 남은 사용량을 알려 주지 않습니다.{' '}
              <a href={info.limitsUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-ink">
                한도 확인
              </a>
            </>
          )}
        </p>
      )}
      <p className="nums text-[13px] text-muted">
        이번 달 이 앱이 보낸 요청 {fmt(usage.monthOk)}번{usage.monthFailed > 0 && `, 실패 ${fmt(usage.monthFailed)}번`}
      </p>
    </div>
  );
}

export function ModelsPage({ status }: { status: Status | null }) {
  const [usage, setUsage] = useState<UsageResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [check, setCheck] = useState<ModelCheckResponse | null>(null);

  const refresh = useCallback(() => {
    setLoading(true);
    fetchUsage()
      .then((u) => {
        setUsage(u);
        setError(null);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
    // 모델 목록 점검은 실패해도 화면의 나머지에는 영향이 없게 따로 불러옵니다.
    fetchModelCheck()
      .then(setCheck)
      .catch(() => setCheck(null));
  }, []);

  useEffect(refresh, [refresh]);

  return (
    <div className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-[60ch]">
          <h1 className="text-[clamp(2rem,5vw,3rem)] font-semibold leading-[1.15] tracking-[-0.03em]">모델 안내<span className="title-period">.</span></h1>
          <p className="mt-2 text-muted">연결할 수 있는 서비스와 모델, 무료 한도, 지금 남은 사용량입니다. 모델 목록에 있는 것은 모두 무료로 쓸 수 있는 모델입니다.</p>
        </div>
        <button type="button" onClick={refresh} disabled={loading} className="btn">
          {loading ? '불러오는 중' : '사용량 새로 고침'}
        </button>
      </div>

      {status && status.autoChain.length > 0 && (
        <section aria-labelledby="auto-order" className="mt-6 border-t border-ink pt-4">
          <h2 id="auto-order" className="text-[14px] font-semibold">
            자동 선택이 시도하는 순서
          </h2>
          <div className="mt-4">
            <RouteMap ids={status.autoChain} />
          </div>
          <p className="mt-2 max-w-[70ch] text-[13px] text-muted">
            첫 역부터 시도하고, 막히거나 답이 늦으면 다음 역으로 갈아탑니다. 종착역은 느려도 끝까지 기다립니다. 키가 없는 서비스는 노선에서 빠집니다.
          </p>
        </section>
      )}

      <nav aria-label="서비스로 바로 가기" className="mt-6 flex flex-wrap gap-2">
        {Object.values(PROVIDERS).map((info) => (
          <button
            key={info.id}
            type="button"
            className="btn"
            onClick={() => {
              const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
              document.getElementById(`p-${info.id}`)?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
            }}
          >
            <span aria-hidden className="size-2 rounded-full" style={{ background: providerColor(info.id) }} />
            {info.name}
          </button>
        ))}
      </nav>

      <div className="mt-4 space-y-5">
        {Object.values(PROVIDERS).map((info) => {
          const configured = status?.providers.find((p) => p.id === info.id)?.configured ?? false;
          const models = MODELS.filter((m) => m.provider === info.id);
          const checked = check?.providers.find((p) => p.id === info.id);
          return (
            <section key={info.id} aria-labelledby={`p-${info.id}`} className="scroll-mt-4 border border-line bg-transparent" style={{ borderLeft: `5px solid ${providerColor(info.id)}` }}>
              <div className="grid gap-5 p-4 md:grid-cols-[1fr_minmax(260px,340px)]">
                <div>
                  <h2 id={`p-${info.id}`} className="flex flex-wrap items-baseline gap-x-3 text-[1.2rem] font-bold">
                    {info.name}
                    <span className={`text-[13px] font-normal ${configured ? '' : 'text-muted'}`}>{configured ? '연결됨' : '키 없음'}</span>
                  </h2>
                  <p className="mt-1">{info.about}</p>
                  <p className="mt-2 text-[14px] text-muted">무료 한도: {info.freeLimit}</p>
                  {checked && (
                    <p className={`mt-2 text-[14px] ${checked.ok && checked.missing.length > 0 ? 'text-danger' : 'text-muted'}`}>
                      모델 목록 점검:{' '}
                      {!checked.ok
                        ? `확인하지 못했습니다. ${checked.error ?? ''}`
                        : checked.missing.length === 0
                          ? '아래 모델이 모두 이 서비스의 현재 목록에 있습니다.'
                          : `${checked.missing.length}개가 이 서비스의 현재 목록에 없습니다. 이름이 바뀌었거나 없어졌을 수 있습니다.`}
                    </p>
                  )}
                </div>
                <div>
                  <h3 className="mb-2 text-[14px] font-semibold">남은 사용량</h3>
                  <UsageBlock info={info} usage={usage?.providers.find((p) => p.id === info.id)} error={error} />
                </div>
              </div>
              <ul className="divide-y divide-line border-t border-line">
                {models.map((m) => (
                  <li key={m.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="font-semibold">{modelDisplayName(m)}</span>
                      {/* 순위는 서버가 알려 준 실제 자동 순서(키가 있는 서비스만)로 보여 줍니다. */}
                      {status && status.autoChain.includes(m.id) && (
                        <span className="rounded-full border border-line px-2 text-[12px]">자동 {status.autoChain.indexOf(m.id) + 1}순위</span>
                      )}
                      {m.thinking && <span className="rounded-full border border-line px-2 text-[12px]">생각하는 모델</span>}
                      {m.vision && <span className="rounded-full border border-line px-2 text-[12px]">사진 읽기</span>}
                      {checked?.ok && checked.missing.includes(m.id) && (
                        <span className="rounded-full border border-danger px-2 text-[12px] text-danger">지금 목록에 없음</span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[15px]">{m.note}</p>
                    <p className="mt-0.5 text-[13px] text-muted">
                      만든 곳 {m.maker}
                      {m.contextWindow !== undefined && `, 한 번에 읽을 수 있는 양 ${fmt(m.contextWindow)}토큰`}
                    </p>
                    <code className="mt-0.5 block break-all font-mono text-[12px] text-muted">{m.id}</code>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <section aria-labelledby="terms" className="mt-8 max-w-[70ch]">
        <h2 id="terms" className="text-[1.1rem] font-bold">
          용어 풀이
        </h2>
        <dl className="mt-2 space-y-2 text-[15px]">
          <div>
            <dt className="font-semibold">토큰</dt>
            <dd className="text-muted">AI가 글을 세는 단위입니다. 한글은 한 글자가 대략 1토큰 안팎이고, 질문과 답변을 합쳐서 셉니다.</dd>
          </div>
          <div>
            <dt className="font-semibold">생각하는 모델</dt>
            <dd className="text-muted">답하기 전에 속으로 풀이 과정을 거치는 모델입니다. 화면에 안 보이는 생각에 쓴 토큰도 한도에서 빠집니다.</dd>
          </div>
          <div>
            <dt className="font-semibold">자동 순위</dt>
            <dd className="text-muted">채팅에서 자동을 고르면 1순위부터 시도하고, 실패하면 다음 순위로 넘어갑니다. 키가 없는 서비스는 건너뜁니다.</dd>
          </div>
          <div>
            <dt className="font-semibold">한 번에 읽을 수 있는 양</dt>
            <dd className="text-muted">질문과 지난 대화를 합쳐 모델이 한 번에 볼 수 있는 최대 길이입니다. 클수록 긴 문서를 통째로 넣을 수 있습니다.</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
