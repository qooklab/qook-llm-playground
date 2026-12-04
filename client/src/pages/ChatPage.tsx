import { useEffect, useRef, useState } from 'react';
import { AUTO_MODEL_ID, type AttemptRecord, type ChatMessage } from '@qook/shared';
import { Answer } from '../components/Answer';
import { ErrorPanel } from '../components/ErrorPanel';
import { ModelSelect } from '../components/ModelSelect';
import { RouteBadge } from '../components/RouteBadge';
import { ChatError, streamChat, type RouteInfo, type Status } from '../lib/api';

interface Turn {
  id: number;
  question: string;
  answer: string;
  /** 이 질문을 보낼 때 고른 모델 (재시도할 때 같은 모델로 보냄) */
  model: string;
  state: 'streaming' | 'done' | 'error';
  route?: RouteInfo | null;
  elapsedMs?: number;
  error?: { message: string; attempts: AttemptRecord[] };
}

let nextId = 1;

const STARTERS = [
  '세종대왕이 한글을 만든 이유를 초등학생에게 설명하듯 알려 줘.',
  '"보고서 잘 받았습니다"를 더 정중한 이메일 문장 세 가지로 바꿔 줘.',
  '파이썬 리스트와 튜플의 차이를 예시 코드와 함께 짧게 정리해 줘.',
];

/** 이전 대화를 OpenAI 메시지 형식으로 바꿉니다. 실패한 턴은 빼고 보냅니다. */
function history(turns: Turn[]): ChatMessage[] {
  return turns.flatMap((t) =>
    t.state === 'done'
      ? [
          { role: 'user' as const, content: t.question },
          { role: 'assistant' as const, content: t.answer },
        ]
      : [],
  );
}

export function ChatPage({ status }: { status: Status | null }) {
  const [model, setModel] = useState(AUTO_MODEL_ID);
  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const busy = turns.some((t) => t.state === 'streaming');
  const noKeys = status !== null && status.providers.every((p) => !p.configured);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [turns]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const update = (id: number, patch: Partial<Turn>) =>
    setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  async function run(turn: Turn, prior: Turn[]) {
    const controller = new AbortController();
    abortRef.current = controller;
    const messages: ChatMessage[] = [...history(prior), { role: 'user', content: turn.question }];
    try {
      const result = await streamChat(
        turn.model,
        messages,
        {
          onRoute: (route) => update(turn.id, { route }),
          onDelta: (answer) => update(turn.id, { answer }),
        },
        controller.signal,
      );
      update(turn.id, { state: 'done', answer: result.text, route: result.route, elapsedMs: result.elapsedMs });
    } catch (err) {
      if (controller.signal.aborted) {
        setTurns((prev) =>
          prev.map((t) => (t.id === turn.id ? { ...t, state: t.answer ? 'done' : 'error', error: t.answer ? undefined : { message: '중지했습니다.', attempts: [] } } : t)),
        );
        return;
      }
      const e = err instanceof ChatError ? err : new ChatError(String(err), 0);
      update(turn.id, { state: 'error', error: { message: e.message, attempts: e.attempts } });
    }
  }

  function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    const turn: Turn = { id: nextId++, question, answer: '', model, state: 'streaming' };
    const prior = turns;
    setTurns([...prior, turn]);
    setInput('');
    void run(turn, prior);
  }

  function retry(turn: Turn) {
    if (busy) return;
    const prior = turns.filter((t) => t.id < turn.id);
    const fresh: Turn = { ...turn, answer: '', state: 'streaming', error: undefined, route: undefined, elapsedMs: undefined };
    setTurns((prev) => prev.map((t) => (t.id === turn.id ? fresh : t)));
    void run(fresh, prior);
  }

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col px-4">
      <div className="flex-1 py-6">
        {turns.length === 0 && (
          <div className="pt-6">
            <h1 className="text-[1.75rem] font-bold leading-tight">무엇이든 한국어로 물어보세요</h1>
            <p className="mt-2 max-w-[56ch] text-muted">
              자동을 고르면 응답이 빠른 모델부터 시도하고, 그 제공사가 잠시 실패하면 다른 제공사로 넘어갑니다. 누가 답했는지는 답변 아래에 표시됩니다.
            </p>
            {noKeys ? (
              <div className="mt-6">
                <ErrorPanel
                  title="API 키를 먼저 넣어 주세요"
                  message="서버에 API 키가 하나도 없습니다. 저장소 루트의 .env에 GROQ_API_KEY나 GEMINI_API_KEY 중 하나 이상을 넣고 서버를 다시 시작하세요. 키 발급 링크는 오른쪽 위에 있습니다."
                />
              </div>
            ) : (
              <div className="mt-6 flex flex-col items-start gap-2">
                {STARTERS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => send(s)}
                    className="rounded-md border border-line bg-surface px-3 py-2 text-left text-[15px] hover:border-ink/40"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <ol className="space-y-8">
          {turns.map((t) => (
            <li key={t.id}>
              <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-lg bg-ink px-4 py-2.5 text-paper">{t.question}</p>
              <div className="mt-4">
                {t.state === 'error' && t.error ? (
                  <ErrorPanel message={t.error.message} attempts={t.error.attempts} onRetry={busy ? undefined : () => retry(t)} />
                ) : (
                  <>
                    <Answer text={t.answer} streaming={t.state === 'streaming'} />
                    {t.route && <RouteBadge route={t.route} elapsedMs={t.state === 'done' ? t.elapsedMs : undefined} />}
                  </>
                )}
              </div>
            </li>
          ))}
        </ol>
        <div ref={bottomRef} />
      </div>

      <form
        className="sticky bottom-0 -mx-4 border-t border-line bg-paper px-4 pb-4 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
          <ModelSelect label="모델" value={model} onChange={setModel} status={status} disabled={busy} />
          {turns.length > 0 && !busy && (
            <button type="button" onClick={() => setTurns([])} className="text-[14px] text-muted underline underline-offset-2 hover:text-ink">
              대화 지우기
            </button>
          )}
        </div>
        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(input);
              }
            }}
            rows={2}
            placeholder="메시지 입력 (Enter로 보내기, Shift+Enter로 줄바꿈)"
            aria-label="메시지"
            className="min-h-[3.25rem] flex-1 resize-y rounded-md border border-line bg-surface px-3 py-2 text-[16px]"
          />
          {busy ? (
            <button type="button" onClick={() => abortRef.current?.abort()} className="h-[3.25rem] rounded-md border border-ink px-4 font-semibold">
              중지
            </button>
          ) : (
            <button type="submit" disabled={!input.trim()} className="h-[3.25rem] rounded-md bg-ink px-5 font-semibold text-paper disabled:opacity-40">
              보내기
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
