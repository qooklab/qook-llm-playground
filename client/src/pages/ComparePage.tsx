import { useEffect, useRef, useState } from 'react';
import { autoChain, findModel, MODELS, modelDisplayName, type AttemptRecord, type ProviderId } from '@qook/shared';
import { Answer } from '../components/Answer';
import { AutoTextarea } from '../components/AutoTextarea';
import { CopyButton } from '../components/CopyButton';
import { ErrorPanel } from '../components/ErrorPanel';
import { ModelSelect } from '../components/ModelSelect';
import { RouteBadge } from '../components/RouteBadge';
import { PRACTICE_EXAMPLES } from '../examples';
import { ChatError, fetchUsage, streamChat, type RouteInfo, type Status } from '../lib/api';
import {
  deleteComparison,
  loadComparisons,
  loadPair,
  saveComparison,
  savePair,
  type Comparison,
  type SavedSide,
  type Verdict,
} from '../lib/comparisons';
import { newConversationId, titleFrom } from '../lib/history';
import { providerColor } from '../lib/providers';
import { sound } from '../lib/sound';

type Side = 'left' | 'right';
const SIDES = ['left', 'right'] as const;

interface Pane {
  model: string;
  state: 'idle' | 'streaming' | 'done' | 'error';
  answer: string;
  route?: RouteInfo | null;
  elapsedMs?: number;
  firstTokenMs?: number;
  error?: { message: string; attempts: AttemptRecord[] };
}

const emptyPane = (model: string): Pane => ({ model, state: 'idle', answer: '' });

/**
 * 기본 비교 짝을 고릅니다. 자동 순위가 높은 모델부터, 서로 다른 서비스에서 하나씩 뽑습니다.
 * 방금 계속 실패한 서비스(failing)는 다른 선택지가 있으면 피합니다.
 */
function defaultPair(status: Status | null, failing: Set<ProviderId>): [string, string] {
  const ok = (p: ProviderId) => status?.providers.find((x) => x.id === p)?.configured ?? false;
  const ordered = [...autoChain(), ...MODELS.filter((m) => m.autoPriority === undefined)].filter((m) => ok(m.provider));
  const healthy = ordered.filter((m) => !failing.has(m.provider));
  const pool = healthy.length >= 2 ? healthy : ordered;
  const first = pool[0];
  const second = pool.find((m) => first && m.provider !== first.provider) ?? pool[1];
  if (first && second) return [first.id, second.id];
  return [MODELS[0].id, MODELS[1].id];
}

const seconds = (ms?: number) => (ms === undefined ? '' : `${(ms / 1000).toFixed(1)}초`);

function toSaved(p: Pane): SavedSide {
  return {
    model: p.model,
    state: p.state === 'done' ? 'done' : 'error',
    answer: p.answer,
    route: p.route,
    elapsedMs: p.elapsedMs,
    firstTokenMs: p.firstTokenMs,
    error: p.error?.message,
  };
}

function fromSaved(s: SavedSide): Pane {
  return {
    model: s.model,
    state: s.state,
    answer: s.answer,
    route: s.route,
    elapsedMs: s.elapsedMs,
    firstTokenMs: s.firstTokenMs,
    error: s.error ? { message: s.error, attempts: [] } : undefined,
  };
}

export function ComparePage({ status }: { status: Status | null }) {
  const [prompt, setPrompt] = useState('');
  const [exampleId, setExampleId] = useState<string | null>(null);
  const [panes, setPanes] = useState<Record<Side, Pane>>(() => {
    const saved = loadPair();
    const [l, r] = saved && findModel(saved.left) && findModel(saved.right) ? [saved.left, saved.right] : defaultPair(status, new Set());
    return { left: emptyPane(l), right: emptyPane(r) };
  });
  /** 사용자가 직접 골랐거나 지난번 선택을 불러왔으면 기본 짝으로 바꾸지 않습니다. */
  const [touched, setTouched] = useState(() => loadPair() !== null);
  const [failing, setFailing] = useState<Set<ProviderId>>(new Set());
  const [saved, setSaved] = useState<Comparison[]>(loadComparisons);
  const [showSaved, setShowSaved] = useState(false);
  const [recordId, setRecordId] = useState<string | null>(null);
  const [verdict, setVerdict] = useState<Verdict | undefined>();
  const [note, setNote] = useState('');
  const controllers = useRef<Partial<Record<Side, AbortController>>>({});
  /** 재시도할 때 같은 질문을 쓰도록, 마지막으로 보낸 질문을 기억합니다. */
  const lastPrompt = useRef('');
  const dirtyRef = useRef(false);

  // 계속 실패한 서비스를 알아 둡니다 (성공 없이 실패만 있는 서비스).
  useEffect(() => {
    fetchUsage()
      .then((u) => setFailing(new Set(u.providers.filter((p) => p.requestsFailed > 0 && p.requestsOk === 0).map((p) => p.id))))
      .catch(() => undefined);
  }, []);

  // 상태를 늦게 받으면 기본 짝을 다시 고릅니다 (사용자가 직접 바꾸기 전까지만).
  useEffect(() => {
    if (touched || !status) return;
    const [l, r] = defaultPair(status, failing);
    setPanes((p) => (p.left.state === 'idle' && p.right.state === 'idle' ? { left: emptyPane(l), right: emptyPane(r) } : p));
  }, [status, failing, touched]);

  useEffect(() => () => Object.values(controllers.current).forEach((c) => c?.abort()), []);

  const busy = panes.left.state === 'streaming' || panes.right.state === 'streaming';
  const settled = SIDES.every((s) => panes[s].state === 'done' || panes[s].state === 'error');
  const patch = (side: Side, p: Partial<Pane>) => setPanes((prev) => ({ ...prev, [side]: { ...prev[side], ...p } }));

  // 양쪽이 모두 끝나면 결과를 저장합니다. 평가나 메모를 바꿔도 다시 저장합니다.
  useEffect(() => {
    if (!settled || !recordId || !dirtyRef.current) return;
    dirtyRef.current = false;
    setSaved(
      saveComparison({
        id: recordId,
        prompt: lastPrompt.current,
        updatedAt: Date.now(),
        left: toSaved(panes.left),
        right: toSaved(panes.right),
        verdict,
        note: note.trim() || undefined,
      }),
    );
  }, [settled, recordId, panes, verdict, note]);

  async function runSide(side: Side, model: string, question: string) {
    controllers.current[side]?.abort();
    const controller = new AbortController();
    controllers.current[side] = controller;
    patch(side, { state: 'streaming', answer: '', route: undefined, error: undefined, elapsedMs: undefined, firstTokenMs: undefined });
    try {
      // 비교 모드는 항상 모델을 직접 지정해서 보냅니다. 서버가 다른 모델로 바꾸지 않습니다.
      const result = await streamChat(
        model,
        [{ role: 'user', content: question }],
        { onRoute: (route) => patch(side, { route }), onDelta: (answer) => patch(side, { answer }) },
        controller.signal,
      );
      dirtyRef.current = true;
      sound.play('arrive');
      patch(side, { state: 'done', answer: result.text, route: result.route, elapsedMs: result.elapsedMs, firstTokenMs: result.firstTokenMs });
    } catch (err) {
      dirtyRef.current = true;
      if (controller.signal.aborted) {
        patch(side, { state: 'error', error: { message: '중지했습니다.', attempts: [] } });
        return;
      }
      const e = err instanceof ChatError ? err : new ChatError(String(err), 0);
      sound.play('error');
      patch(side, { state: 'error', error: { message: e.message, attempts: e.attempts } });
    }
  }

  function compare() {
    const question = prompt.trim();
    if (!question || busy) return;
    lastPrompt.current = question;
    sound.play('send');
    setRecordId(newConversationId());
    setVerdict(undefined);
    setNote('');
    savePair(panes.left.model, panes.right.model);
    void runSide('left', panes.left.model, question);
    void runSide('right', panes.right.model, question);
  }

  function pickModel(side: Side, model: string) {
    setTouched(true);
    setRecordId(null);
    const next = { ...panes, [side]: emptyPane(model) };
    savePair(next.left.model, next.right.model);
    setPanes(next);
  }

  function openSaved(c: Comparison) {
    Object.values(controllers.current).forEach((x) => x?.abort());
    lastPrompt.current = c.prompt;
    setPrompt(c.prompt);
    setExampleId(null);
    setPanes({ left: fromSaved(c.left), right: fromSaved(c.right) });
    setRecordId(c.id);
    setVerdict(c.verdict);
    setNote(c.note ?? '');
    setTouched(true);
    setShowSaved(false);
  }

  function removeSaved(id: string) {
    setSaved(deleteComparison(id));
    if (id === recordId) setRecordId(null);
  }

  const example = PRACTICE_EXAMPLES.find((e) => e.id === exampleId);
  const same = panes.left.model === panes.right.model;
  const nameOf = (side: Side) => {
    const m = findModel(panes[side].model);
    return m ? modelDisplayName(m) : panes[side].model;
  };
  const stats: Array<{ label: string; value: (p: Pane) => string }> = [
    { label: '답이 시작되기까지', value: (p) => seconds(p.firstTokenMs) },
    { label: '전체 걸린 시간', value: (p) => seconds(p.elapsedMs) },
    { label: '답변 글자 수', value: (p) => (p.state === 'done' ? `${p.answer.length.toLocaleString('ko-KR')}자` : '') },
  ];

  return (
    <div className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-[60ch]">
          <h1 className="text-[clamp(2rem,5vw,3rem)] font-semibold leading-[1.15] tracking-[-0.03em]">
            같은 질문, 두 모델<span className="title-period">.</span>
          </h1>
          <p className="mt-2 text-muted">
            왼쪽과 오른쪽에 고른 모델로만 답을 받습니다. 한쪽이 실패해도 다른 모델로 바꾸지 않고, 그쪽에만 오류와 재시도 버튼이 나옵니다.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowSaved((v) => !v)}
          aria-expanded={showSaved}
          className="btn"
        >
          지난 비교 {saved.length}개
        </button>
      </div>

      {showSaved && (
        <section aria-label="지난 비교" className="mt-3 max-w-[760px] border border-line p-3">
          {saved.length === 0 ? (
            <p className="text-[14px] text-muted">아직 저장된 비교가 없습니다. 두 모델의 답이 끝나면 자동으로 저장됩니다.</p>
          ) : (
            <ul className="max-h-72 divide-y divide-line overflow-y-auto">
              {saved.map((c) => (
                <li key={c.id} className="flex items-center gap-3 py-2">
                  <button type="button" onClick={() => openSaved(c)} disabled={busy} className="min-w-0 flex-1 text-left hover:text-accent disabled:opacity-50">
                    <span className={`block truncate text-[15px] ${c.id === recordId ? 'font-semibold' : ''}`}>{titleFrom(c.prompt)}</span>
                    <span className="block truncate text-[12px] text-muted">
                      {new Date(c.updatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })},{' '}
                      {findModel(c.left.model)?.label ?? c.left.model} 대 {findModel(c.right.model)?.label ?? c.right.model}
                      {c.verdict && `, 평가: ${c.verdict === 'tie' ? '비슷함' : c.verdict === 'left' ? '왼쪽' : '오른쪽'}`}
                    </span>
                  </button>
                  <button type="button" onClick={() => removeSaved(c.id)} disabled={busy} className="shrink-0 text-[13px] text-muted hover:text-danger disabled:opacity-50">
                    삭제
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-[12px] text-muted">비교 결과는 이 브라우저에만 저장되고 최근 30개까지 보관합니다.</p>
        </section>
      )}

      <section className="mt-6 max-w-[760px]">
        <h2 className="text-[14px] font-semibold">실습 예제</h2>
        <div className="mt-2 flex flex-wrap gap-2">
          {PRACTICE_EXAMPLES.map((e) => (
            <button
              key={e.id}
              type="button"
              disabled={busy}
              aria-pressed={e.id === exampleId}
              onClick={() => {
                setExampleId(e.id);
                setPrompt(e.prompt);
              }}
              className="btn"
            >
              {e.title}
            </button>
          ))}
        </div>
        {example && <p className="mt-2 text-[14px] text-muted">살펴볼 점: {example.description}</p>}

        <label className="mt-5 block">
          <span className="text-[13px] text-muted">질문</span>
          <AutoTextarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            maxHeight={300}
            placeholder="두 모델에 보낼 질문을 입력하거나, 위의 예제를 고르세요."
            className="field mt-1 text-[15px] leading-relaxed"
          />
        </label>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" onClick={compare} disabled={!prompt.trim() || busy} data-sound="none" data-magnet className="btn-primary pl-4">
            {busy ? '답변 받는 중' : '두 모델에 보내기'}
            <span className="cta-dot" aria-hidden>
              <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 9 9 3M4.2 3H9v4.8" />
              </svg>
            </span>
          </button>
          <span className="text-[13px] text-muted">모델은 아래 답변 칸 위에서 고릅니다.</span>
        </div>
      </section>
      {same && <p className="mt-2 text-[14px] text-muted">양쪽에 같은 모델을 골랐습니다. 같은 모델의 답이 매번 어떻게 달라지는지 볼 때 쓰세요.</p>}

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {SIDES.map((side) => (
          <PaneView
            key={side}
            side={side}
            pane={panes[side]}
            status={status}
            busy={busy}
            onPick={(m) => pickModel(side, m)}
            onRetry={() => runSide(side, panes[side].model, lastPrompt.current)}
          />
        ))}
      </div>

      {settled && (
        <div className="mt-8 grid gap-8 border-t border-ink pt-6 md:grid-cols-2">
          <section aria-labelledby="numbers">
            <h2 id="numbers" className="text-[1.1rem] font-semibold">
              숫자로 비교
            </h2>
            <table className="mt-2 w-full text-[14px]">
              <thead>
                <tr className="border-b border-line text-left text-muted">
                  <th className="py-1.5 font-normal" />
                  <th className="py-1.5 font-normal">{nameOf('left')}</th>
                  <th className="py-1.5 font-normal">{nameOf('right')}</th>
                </tr>
              </thead>
              <tbody>
                {stats.map((row) => (
                  <tr key={row.label} className="border-b border-line">
                    <th scope="row" className="py-1.5 pr-3 text-left font-normal text-muted">
                      {row.label}
                    </th>
                    {SIDES.map((s) => (
                      <td key={s} className="py-1.5 tabular-nums">
                        {row.value(panes[s]) || <span className="text-muted">없음</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[12px] text-muted">시간은 이 브라우저에서 잰 값이라 인터넷 상태에 따라 달라집니다.</p>
          </section>

          <section aria-labelledby="verdict">
            <h2 id="verdict" className="text-[1.1rem] font-semibold">
              내 평가
            </h2>
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="어느 답이 더 나은가요">
              {(
                [
                  ['left', '왼쪽이 낫다'],
                  ['tie', '비슷하다'],
                  ['right', '오른쪽이 낫다'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={verdict === value}
                  onClick={() => {
                    dirtyRef.current = true;
                    setVerdict(verdict === value ? undefined : value);
                  }}
                  className="btn"
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="mt-3 block">
              <span className="text-[13px] text-muted">그렇게 본 이유</span>
              <AutoTextarea
                value={note}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setNote(e.target.value);
                }}
                rows={2}
                placeholder="예: 왼쪽은 날짜를 정확히 바꿨지만 오른쪽은 다음 주 수요일을 그대로 두었다."
                className="field mt-1 text-[15px]"
              />
            </label>
            <p className="mt-1 text-[12px] text-muted">평가와 메모는 이 비교 결과와 함께 자동으로 저장됩니다.</p>
          </section>
        </div>
      )}
    </div>
  );
}

interface PaneProps {
  side: Side;
  pane: Pane;
  status: Status | null;
  busy: boolean;
  onPick: (model: string) => void;
  onRetry: () => void;
}

function PaneView({ side, pane, status, busy, onPick, onRetry }: PaneProps) {
  const model = MODELS.find((m) => m.id === pane.model);
  return (
    <section
      aria-label={side === 'left' ? '왼쪽 답변' : '오른쪽 답변'}
      className="min-w-0 border border-line bg-transparent p-4"
      style={{ borderTop: `4px solid ${providerColor(model?.provider)}` }}
    >
      {/* 모델을 답변 칸 바로 위에서 골라서, 어느 쪽이 어느 모델인지 한눈에 보이게 합니다. */}
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="sr-only">{model ? modelDisplayName(model) : pane.model}</h2>
        <ModelSelect
          hideLabel
          label={side === 'left' ? '왼쪽 모델' : '오른쪽 모델'}
          value={pane.model}
          allowAuto={false}
          status={status}
          disabled={busy}
          onChange={onPick}
        />
        <span className="text-[12px] text-muted">{side === 'left' ? '왼쪽' : '오른쪽'}</span>
      </header>
      <div className="mt-3">
        {pane.state === 'idle' && <p className="text-muted">질문을 보내면 {model ? modelDisplayName(model) : '이 모델'}의 답이 여기에 나옵니다.</p>}
        {pane.state === 'error' && pane.error && (
          <ErrorPanel message={pane.error.message} attempts={pane.error.attempts} onRetry={onRetry} retryLabel="이쪽만 다시 시도" />
        )}
        {(pane.state === 'streaming' || pane.state === 'done') && (
          <>
            <Answer text={pane.answer} streaming={pane.state === 'streaming'} />
            {pane.route && <RouteBadge route={pane.route} elapsedMs={pane.state === 'done' ? pane.elapsedMs : undefined} />}
            {pane.state === 'done' && (
              <div className="mt-3">
                <CopyButton label="답변 복사" getText={() => pane.answer} />
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
