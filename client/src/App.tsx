import { useEffect, useState } from 'react';
import { ChatPage } from './pages/ChatPage';
import { ComparePage } from './pages/ComparePage';
import { fetchStatus, getAppToken, setAppToken, type Status } from './lib/api';

type Tab = 'chat' | 'compare';

const tabFromHash = (): Tab => (window.location.hash === '#/compare' ? 'compare' : 'chat');

export function App() {
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [token, setToken] = useState(getAppToken);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    fetchStatus()
      .then(setStatus)
      .catch((e: Error) => setStatusError(e.message));
  }, []);

  const go = (t: Tab) => {
    window.location.hash = t === 'compare' ? '#/compare' : '#/';
    setTab(t);
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line">
        <div className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <a href="#/" onClick={() => go('chat')} className="flex items-center gap-2 font-bold">
            <span aria-hidden className="flex">
              <span className="size-3 rounded-full bg-gemini" />
              <span className="-ml-1 size-3 rounded-full bg-groq" />
            </span>
            qook LLM 플레이그라운드
          </a>
          <nav aria-label="화면" className="flex gap-1">
            {(
              [
                ['chat', '채팅'],
                ['compare', '모델 비교'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => go(id)}
                aria-current={tab === id ? 'page' : undefined}
                className={`rounded-md px-3 py-1 text-[15px] ${tab === id ? 'bg-ink font-semibold text-paper' : 'text-muted hover:text-ink'}`}
              >
                {label}
              </button>
            ))}
          </nav>
          <ul className="ml-auto flex flex-wrap gap-x-4 text-[13px]" aria-label="제공사 연결 상태">
            {status?.providers.map((p) => (
              <li key={p.id} className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="size-2.5 rounded-full border-2"
                  style={{
                    borderColor: p.id === 'groq' ? 'var(--groq)' : 'var(--gemini)',
                    background: p.configured ? (p.id === 'groq' ? 'var(--groq)' : 'var(--gemini)') : 'transparent',
                  }}
                />
                {p.configured ? (
                  <span>{p.name} 연결됨</span>
                ) : (
                  <a href={p.keyUrl} target="_blank" rel="noreferrer" className="text-muted underline underline-offset-2">
                    {p.name} 키 발급
                  </a>
                )}
              </li>
            ))}
            {statusError && <li className="text-danger">{statusError}</li>}
          </ul>
        </div>
        {status?.authRequired && (
          <div className="mx-auto flex w-full max-w-[1200px] items-center gap-2 px-4 pb-3 text-[14px]">
            <label htmlFor="app-token" className="text-muted">
              접속 토큰
            </label>
            <input
              id="app-token"
              type="password"
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setAppToken(e.target.value.trim());
              }}
              placeholder="서버의 APP_TOKEN"
              className="w-56 rounded-md border border-line bg-surface px-2 py-1"
            />
          </div>
        )}
      </header>

      {tab === 'chat' ? <ChatPage status={status} /> : <ComparePage status={status} />}
    </div>
  );
}
