import { useEffect, useRef, useState } from 'react';
import { AUTO_MODEL_ID, findModel, MODELS, PROVIDERS, type AttemptRecord, type ChatMessage } from '@qook/shared';
import { Answer } from '../components/Answer';
import { AutoTextarea } from '../components/AutoTextarea';
import { CopyButton } from '../components/CopyButton';
import { ErrorPanel } from '../components/ErrorPanel';
import { HistoryList } from '../components/HistoryList';
import { ModelSelect } from '../components/ModelSelect';
import { RouteBadge } from '../components/RouteBadge';
import { RouteMap } from '../components/RouteMap';
import { ChatError, streamChat, type RouteInfo, type Status } from '../lib/api';
import { sound } from '../lib/sound';
import {
  deleteConversation,
  loadConversations,
  newConversationId,
  renameConversation,
  saveConversation,
  titleFrom,
  type Conversation,
} from '../lib/history';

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

/** 자주 쓰는 역할·말투. 고르면 아래 입력 칸에 채워지고, 고쳐 쓸 수 있습니다. */
const ROLE_PRESETS = [
  { label: '쉬운 설명', text: '초등학생도 이해할 수 있게 쉬운 말과 짧은 문장으로 설명해 주세요. 어려운 낱말은 풀어서 써 주세요.' },
  { label: '짧게', text: '핵심만 세 문장 이내로 답해 주세요.' },
  { label: '영어 선생님', text: '당신은 친절한 영어 선생님입니다. 제가 쓴 영어 문장을 고쳐 주고, 왜 고쳤는지 한국어로 짧게 설명해 주세요.' },
  { label: '꼼꼼한 검토자', text: '제 글이나 생각에서 빈틈과 반대 의견을 먼저 짚어 주세요. 칭찬은 생략해도 됩니다.' },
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

/** 화면이 맨 아래 근처에 있는지. 답변이 나오는 동안 이때만 따라 내려갑니다. */
const nearBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120;

export function ChatPage({ status }: { status: Status | null }) {
  const [model, setModel] = useState(AUTO_MODEL_ID);
  const [system, setSystem] = useState('');
  const [showRole, setShowRole] = useState(false);
  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>(loadConversations);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  /** 맨 아래에서 벗어나 있으면 true. "맨 아래로" 버튼을 보여 줍니다. */
  const [away, setAway] = useState(false);
  /** 새 답변이 끝났을 때만 저장하도록 표시해 둡니다 (지난 대화를 열기만 했을 때는 저장하지 않음). */
  const dirtyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  /** 사용자가 위로 올려 읽는 중이면 false. 그동안은 화면을 끌어내리지 않습니다. */
  const stickRef = useRef(true);
  const busy = turns.some((t) => t.state === 'streaming');
  const noKeys = status !== null && status.providers.every((p) => !p.configured);
  const configured = (provider: string) => status?.providers.find((p) => p.id === provider)?.configured ?? false;

  useEffect(() => {
    const onScroll = () => {
      stickRef.current = nearBottom();
      setAway(!stickRef.current);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (stickRef.current) bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [turns]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // 답변이 끝날 때마다 이 브라우저에 대화를 저장합니다. 실패한 질문은 저장하지 않습니다.
  useEffect(() => {
    if (busy || !dirtyRef.current || !conversationId) return;
    dirtyRef.current = false;
    const done = turns.filter((t) => t.state === 'done');
    if (done.length === 0) return;
    setConversations((prev) =>
      saveConversation({
        id: conversationId,
        // 이름을 바꿔 둔 대화는 그 이름을 그대로 씁니다.
        title: prev.find((c) => c.id === conversationId)?.title ?? titleFrom(done[0].question),
        updatedAt: Date.now(),
        model,
        system: system.trim() || undefined,
        turns: done.map(({ id, question, answer, model: m, route, elapsedMs }) => ({ id, question, answer, model: m, route, elapsedMs })),
      }),
    );
  }, [turns, busy, conversationId, model, system]);

  function scrollToBottom() {
    stickRef.current = true;
    setAway(false);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    bottomRef.current?.scrollIntoView({ block: 'end', behavior: calm ? 'auto' : 'smooth' });
  }

  function startNew() {
    abortRef.current?.abort();
    setTurns([]);
    setConversationId(null);
    setSystem('');
    setShowRole(false);
    setShowHistory(false);
  }

  function openConversation(c: Conversation) {
    abortRef.current?.abort();
    nextId = Math.max(nextId, ...c.turns.map((t) => t.id + 1));
    setTurns(c.turns.map((t) => ({ ...t, state: 'done' as const })));
    setConversationId(c.id);
    setModel(c.model === AUTO_MODEL_ID || findModel(c.model) ? c.model : AUTO_MODEL_ID);
    setSystem(c.system ?? '');
    setShowHistory(false);
    stickRef.current = true;
  }

  function removeConversation(id: string) {
    setConversations(deleteConversation(id));
    if (id === conversationId) {
      setTurns([]);
      setConversationId(null);
    }
  }

  const update = (id: number, patch: Partial<Turn>) =>
    setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  async function run(turn: Turn, prior: Turn[]) {
    const controller = new AbortController();
    abortRef.current = controller;
    const role = system.trim();
    const messages: ChatMessage[] = [
      ...(role ? [{ role: 'system' as const, content: role }] : []),
      ...history(prior),
      { role: 'user', content: turn.question },
    ];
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
      dirtyRef.current = true;
      // 다른 서비스로 갈아타서 받은 답은 소리가 다릅니다.
      sound.play(result.route && result.route.failed.length > 0 ? 'transfer' : 'arrive');
      update(turn.id, { state: 'done', answer: result.text, route: result.route, elapsedMs: result.elapsedMs });
    } catch (err) {
      if (controller.signal.aborted) {
        setTurns((prev) =>
          prev.map((t) => (t.id === turn.id ? { ...t, state: t.answer ? 'done' : 'error', error: t.answer ? undefined : { message: '중지했습니다.', attempts: [] } } : t)),
        );
        return;
      }
      const e = err instanceof ChatError ? err : new ChatError(String(err), 0);
      sound.play('error');
      update(turn.id, { state: 'error', error: { message: e.message, attempts: e.attempts } });
    }
  }

  function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    const turn: Turn = { id: nextId++, question, answer: '', model, state: 'streaming' };
    const prior = turns;
    if (!conversationId) setConversationId(newConversationId());
    stickRef.current = true;
    sound.play('send');
    setTurns([...prior, turn]);
    setInput('');
    void run(turn, prior);
  }

  /** 같은 질문을 다시 보냅니다. modelId를 주면 그 모델로 바꿔서 묻습니다. */
  function retry(turn: Turn, modelId?: string) {
    if (busy) return;
    const prior = turns.filter((t) => t.id < turn.id);
    const fresh: Turn = { ...turn, model: modelId ?? turn.model, answer: '', state: 'streaming', error: undefined, route: undefined, elapsedMs: undefined };
    setTurns((prev) => prev.map((t) => (t.id === turn.id ? fresh : t)));
    void run(fresh, prior);
  }

  const lastId = turns[turns.length - 1]?.id;
  const historyList = (
    <HistoryList
      conversations={conversations}
      currentId={conversationId}
      busy={busy}
      onOpen={openConversation}
      onDelete={removeConversation}
      onRename={(id, title) => setConversations(renameConversation(id, title))}
    />
  );
  const pill = 'btn';

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-1 gap-10 px-4">
      {/* 넓은 화면: 지난 대화가 왼쪽에 항상 보입니다. */}
      <aside aria-label="지난 대화" className="hidden w-64 shrink-0 lg:block">
        <div className="sticky top-0 max-h-dvh overflow-y-auto pb-6 pt-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold">지난 대화 {conversations.length}개</h2>
            <button type="button" onClick={startNew} disabled={turns.length === 0} className={pill}>
              새 대화
            </button>
          </div>
          {historyList}
        </div>
      </aside>

      <div className="mx-auto flex w-full min-w-0 max-w-[760px] flex-1 flex-col">
        {/* 좁은 화면: 버튼을 눌러 목록을 엽니다. */}
        <div className="flex items-center justify-between gap-2 pt-4 lg:hidden">
          <button type="button" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory} className={pill}>
            지난 대화 {conversations.length}개
          </button>
          {turns.length > 0 && (
            <button type="button" onClick={startNew} className={pill}>
              새 대화
            </button>
          )}
        </div>
        {showHistory && (
          <section aria-label="지난 대화" className="mt-2 max-h-[60dvh] overflow-y-auto border border-line p-3 lg:hidden">
            {historyList}
          </section>
        )}

        <div className="flex-1 py-6">
          {turns.length === 0 && (
            <div className="pt-6">
              <h1 className="text-[clamp(2rem,5vw,3rem)] font-semibold leading-[1.15] tracking-[-0.03em]">
                무엇이든 한국어로 물어보세요<span className="title-period">.</span>
              </h1>
              {status && status.autoChain.length > 0 && (
                <div className="mt-7">
                  <RouteMap ids={status.autoChain} animate />
                  <p className="mt-3 max-w-[60ch] text-[14px] text-muted">
                    자동 선택은 첫 역부터 시도합니다. 막히거나 답이 늦으면 다음 역으로 갈아타고, 어디서 답했는지는 답변 아래에 남깁니다.
                  </p>
                </div>
              )}
              {noKeys ? (
                <div className="mt-6">
                  <ErrorPanel
                    title="API 키를 먼저 넣어 주세요"
                    message="서버에 API 키가 하나도 없습니다. 저장소 루트의 .env에 키를 하나 이상 넣고 서버를 다시 시작하세요. 키 발급 링크는 모델 안내 화면에 있습니다."
                  />
                </div>
              ) : (
                <div className="mt-8 flex flex-col items-start gap-2">
                  {STARTERS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => send(s)}
                      className="border-b border-line py-2.5 text-left text-[15px] hover:border-ink hover:text-accent"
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
                <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-[20px] rounded-br-[4px] bg-ink px-4 py-2.5 text-paper">{t.question}</p>
                <div className="mt-4">
                  {t.state === 'error' && t.error ? (
                    <ErrorPanel message={t.error.message} attempts={t.error.attempts} onRetry={busy ? undefined : () => retry(t)} />
                  ) : (
                    <>
                      <Answer text={t.answer} streaming={t.state === 'streaming'} />
                      {/* 남은 사용량은 마지막 답변에만 보여 줘서 긴 대화가 지저분해지지 않게 합니다. */}
                      {t.route && <RouteBadge route={t.route} elapsedMs={t.state === 'done' ? t.elapsedMs : undefined} showQuota={t.id === lastId} />}
                      {t.state === 'done' && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <CopyButton label="답변 복사" getText={() => t.answer} />
                          {/* 다시 묻기는 마지막 질문에서만 합니다. 앞의 답을 바꾸면 뒤 대화와 맞지 않게 되기 때문입니다. */}
                          {t.id === lastId && !busy && (
                            <>
                              <button type="button" onClick={() => retry(t)} className="btn btn-sm">
                                다시 답변받기
                              </button>
                              <select
                                value=""
                                onChange={(e) => e.target.value && retry(t, e.target.value)}
                                aria-label="다른 모델로 다시 묻기"
                                className="select select-sm"
                              >
                                <option value="">다른 모델로 다시 묻기</option>
                                {Object.values(PROVIDERS)
                                  .filter((p) => configured(p.id))
                                  .map((p) => (
                                    <optgroup key={p.id} label={p.name}>
                                      {MODELS.filter((m) => m.provider === p.id).map((m) => (
                                        <option key={m.id} value={m.id}>
                                          {m.label}
                                        </option>
                                      ))}
                                    </optgroup>
                                  ))}
                              </select>
                            </>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <div ref={bottomRef} />
        </div>

        <form
          className="sticky bottom-0 -mx-4 bg-paper px-4 pb-4 pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          {away && turns.length > 0 && (
            <button type="button" onClick={scrollToBottom} className="btn btn-sm absolute -top-10 left-1/2 -translate-x-1/2 bg-paper">
              맨 아래로
            </button>
          )}
          {showRole && (
            <div className="mb-2 rounded-[14px] border border-line p-3">
              <label htmlFor="role" className="text-[13px] text-muted">
                이 대화에서 AI가 따를 역할이나 말투를 적어 주세요. 비워 두면 평소대로 답합니다.
              </label>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {ROLE_PRESETS.map((p) => (
                  <button key={p.label} type="button" onClick={() => setSystem(p.text)} disabled={busy} aria-pressed={system === p.text} className="btn btn-sm">
                    {p.label}
                  </button>
                ))}
                {system && (
                  <button type="button" onClick={() => setSystem('')} disabled={busy} className="px-1 text-[13px] text-muted underline underline-offset-2 hover:text-ink">
                    지우기
                  </button>
                )}
              </div>
              <AutoTextarea
                id="role"
                value={system}
                onChange={(e) => setSystem(e.target.value)}
                rows={1}
                maxHeight={140}
                disabled={busy}
                placeholder="예: 초등학생도 이해할 수 있게 쉬운 말로 설명해 주세요."
                className="field mt-2 text-[15px]"
              />
            </div>
          )}
          <div className="composer">
            <AutoTextarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(input);
                }
              }}
              rows={1}
              maxHeight={220}
              placeholder="무엇이든 물어보세요"
              aria-label="메시지"
            />
            <div className="flex items-center gap-2 px-2.5 pb-2.5 pt-1.5">
              {/* 좁은 화면에서는 선택 상자가 남는 폭만 차지해서 세 가지가 한 줄에 들어갑니다. */}
              <ModelSelect hideLabel label="모델" value={model} onChange={setModel} status={status} disabled={busy} className="flex-1 md:flex-none" />
              <button type="button" onClick={() => setShowRole((v) => !v)} aria-expanded={showRole} className="btn">
                역할·말투
                {system.trim() && (
                  <>
                    <span aria-hidden className="size-1.5 rounded-full bg-accent" />
                    <span className="sr-only">지정됨</span>
                  </>
                )}
              </button>
              <span className="ml-auto hidden text-[12px] text-muted md:inline">Enter로 보내기, Shift+Enter로 줄바꿈</span>
              {busy ? (
                <button type="button" onClick={() => abortRef.current?.abort()} className="btn">
                  중지
                </button>
              ) : (
                <button type="submit" disabled={!input.trim()} data-sound="none" className="btn-primary pl-4">
                  보내기
                  <span className="cta-dot" aria-hidden>
                    <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 9 9 3M4.2 3H9v4.8" />
                    </svg>
                  </span>
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
