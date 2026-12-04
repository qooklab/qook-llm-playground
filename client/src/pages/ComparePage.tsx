import { useEffect, useRef, useState } from 'react';
import { MODELS, modelDisplayName, type AttemptRecord, type ProviderId } from '@qook/shared';
import { Answer } from '../components/Answer';
import { ErrorPanel } from '../components/ErrorPanel';
import { ModelSelect } from '../components/ModelSelect';
import { RouteBadge } from '../components/RouteBadge';
import { MEETING_EXAMPLE } from '../examples/meeting';
import { ChatError, streamChat, type RouteInfo, type Status } from '../lib/api';

type Side = 'left' | 'right';

interface Pane {
  model: string;
  state: 'idle' | 'streaming' | 'done' | 'error';
  answer: string;
  route?: RouteInfo | null;
  elapsedMs?: number;
  error?: { message: string; attempts: AttemptRecord[] };
}

const emptyPane = (model: string): Pane => ({ model, state: 'idle', answer: '' });

/** 기본 비교 짝: 가능하면 서로 다른 제공사의 첫 모델끼리 */
function defaultPair(status: Status | null): [string, string] {
  const ok = (p: ProviderId) => status?.providers.find((x) => x.id === p)?.configured ?? false;
  const usable = MODELS.filter((m) => ok(m.provider));
  const firstOf = (p: ProviderId) => usable.find((m) => m.provider === p)?.id;
  const gemini = firstOf('gemini');
  const groq = firstOf('groq');
  if (gemini && groq) return [gemini, groq];
  if (usable.length >= 2) return [usable[0].id, usable[1].id];
  return [MODELS.find((m) => m.provider === 'gemini')!.id, MODELS.find((m) => m.provider === 'groq')!.id];
}

export function ComparePage({ status }: { status: Status | null }) {
  const [prompt, setPrompt] = useState('');
  const [panes, setPanes] = useState<Record<Side, Pane>>(() => {
    const [l, r] = defaultPair(status);
    return { left: emptyPane(l), right: emptyPane(r) };
  });
  const [touched, setTouched] = useState(false);
  const controllers = useRef<Partial<Record<Side, AbortController>>>({});
  /** 재시도할 때 같은 질문을 쓰도록, 마지막으로 보낸 질문을 기억합니다. */
  const lastPrompt = useRef('');

  // 상태를 늦게 받으면 기본 짝을 다시 고릅니다 (사용자가 직접 바꾸기 전까지만).
  useEffect(() => {
    if (touched || !status) return;
    const [l, r] = defaultPair(status);
    setPanes((p) => ({ left: { ...p.left, model: l }, right: { ...p.right, model: r } }));
  }, [status, touched]);

  useEffect(() => () => Object.values(controllers.current).forEach((c) => c?.abort()), []);

  const busy = panes.left.state === 'streaming' || panes.right.state === 'streaming';
  const patch = (side: Side, p: Partial<Pane>) => setPanes((prev) => ({ ...prev, [side]: { ...prev[side], ...p } }));

  async function runSide(side: Side, model: string, question: string) {
    controllers.current[side]?.abort();
    const controller = new AbortController();
    controllers.current[side] = controller;
    patch(side, { state: 'streaming', answer: '', route: undefined, error: undefined, elapsedMs: undefined });
    try {
      // 비교 모드는 항상 모델을 직접 지정해서 보냅니다. 서버가 다른 모델로 바꾸지 않습니다.
      const result = await streamChat(
        model,
        [{ role: 'user', content: question }],
        { onRoute: (route) => patch(side, { route }), onDelta: (answer) => patch(side, { answer }) },
        controller.signal,
      );
      patch(side, { state: 'done', answer: result.text, route: result.route, elapsedMs: result.elapsedMs });
    } catch (err) {
      if (controller.signal.aborted) {
        patch(side, { state: 'error', error: { message: '중지했습니다.', attempts: [] } });
        return;
      }
      const e = err instanceof ChatError ? err : new ChatError(String(err), 0);
      patch(side, { state: 'error', error: { message: e.message, attempts: e.attempts } });
    }
  }

  function compare() {
    const question = prompt.trim();
    if (!question || busy) return;
    lastPrompt.current = question;
    void runSide('left', panes.left.model, question);
    void runSide('right', panes.right.model, question);
  }

  const same = panes.left.model === panes.right.model;

  return (
    <div className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-6">
      <section className="max-w-[760px]">
        <h1 className="text-[1.75rem] font-bold leading-tight">같은 질문, 두 모델</h1>
        <p className="mt-2 max-w-[60ch] text-muted">
          왼쪽과 오른쪽에 고른 모델로만 답을 받습니다. 한쪽이 실패해도 다른 모델로 바꾸지 않고, 그쪽에만 오류와 재시도 버튼이 나옵니다.
        </p>

        <div className="mt-5 rounded-md border border-line bg-surface p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-semibold">실습 예제: {MEETING_EXAMPLE.title}</p>
            <button
              type="button"
              onClick={() => setPrompt(MEETING_EXAMPLE.prompt)}
              disabled={busy}
              className="rounded-md border border-ink px-3 py-1 text-[14px] font-semibold disabled:opacity-40"
            >
              예제 넣기
            </button>
          </div>
          <p className="mt-1 text-[14px] text-muted">{MEETING_EXAMPLE.description}</p>
        </div>

        <label className="mt-5 block">
          <span className="text-[13px] text-muted">질문</span>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={8}
            placeholder="두 모델에 보낼 질문을 입력하거나, 위의 예제를 넣으세요."
            className="mt-1 w-full resize-y rounded-md border border-line bg-surface px-3 py-2 text-[15px] leading-relaxed"
          />
        </label>
      </section>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <ModelSelect
          label="왼쪽 모델"
          value={panes.left.model}
          allowAuto={false}
          status={status}
          disabled={busy}
          onChange={(m) => {
            setTouched(true);
            setPanes((p) => ({ ...p, left: emptyPane(m) }));
          }}
        />
        <ModelSelect
          label="오른쪽 모델"
          value={panes.right.model}
          allowAuto={false}
          status={status}
          disabled={busy}
          onChange={(m) => {
            setTouched(true);
            setPanes((p) => ({ ...p, right: emptyPane(m) }));
          }}
        />
        <button
          type="button"
          onClick={compare}
          disabled={!prompt.trim() || busy}
          className="h-[2.4rem] rounded-md bg-ink px-5 font-semibold text-paper disabled:opacity-40"
        >
          {busy ? '답변 받는 중' : '두 모델에 보내기'}
        </button>
      </div>
      {same && <p className="mt-2 text-[14px] text-muted">양쪽에 같은 모델을 골랐습니다. 같은 모델의 답이 매번 어떻게 달라지는지 볼 때 쓰세요.</p>}

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {(['left', 'right'] as const).map((side) => (
          <PaneView
            key={side}
            side={side}
            pane={panes[side]}
            onRetry={() => runSide(side, panes[side].model, lastPrompt.current)}
          />
        ))}
      </div>
    </div>
  );
}

function PaneView({ side, pane, onRetry }: { side: Side; pane: Pane; onRetry: () => void }) {
  const model = MODELS.find((m) => m.id === pane.model);
  const color = model?.provider === 'groq' ? 'var(--groq)' : 'var(--gemini)';
  return (
    <section
      aria-label={side === 'left' ? '왼쪽 답변' : '오른쪽 답변'}
      className="min-w-0 rounded-md border border-line bg-surface p-4"
      style={{ borderTop: `4px solid ${color}` }}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="font-semibold">
          {model ? modelDisplayName(model) : pane.model}
        </h2>
        <code className="font-mono text-[12px] text-muted">{model?.upstreamId}</code>
      </header>
      <div className="mt-3">
        {pane.state === 'idle' && <p className="text-muted">질문을 보내면 이 모델의 답이 여기에 나옵니다.</p>}
        {pane.state === 'error' && pane.error && (
          <ErrorPanel message={pane.error.message} attempts={pane.error.attempts} onRetry={onRetry} retryLabel="이쪽만 다시 시도" />
        )}
        {(pane.state === 'streaming' || pane.state === 'done') && (
          <>
            <Answer text={pane.answer} streaming={pane.state === 'streaming'} />
            {pane.route && <RouteBadge route={pane.route} elapsedMs={pane.state === 'done' ? pane.elapsedMs : undefined} />}
          </>
        )}
      </div>
    </section>
  );
}
