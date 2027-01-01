import { useEffect, useState } from 'react';
import { ChatPage } from './pages/ChatPage';
import { ComparePage } from './pages/ComparePage';
import { ModelsPage } from './pages/ModelsPage';
import { fetchStatus, getAppToken, setAppToken, type Status } from './lib/api';
import { providerColor } from './lib/providers';
import { attachSound, sound } from './lib/sound';
import { IntroLoader } from './components/IntroLoader';
import { SoundToggle } from './components/SoundToggle';

type Tab = 'chat' | 'compare' | 'models';

const HASH: Record<Tab, string> = { chat: '#/', compare: '#/compare', models: '#/models' };
const tabFromHash = (): Tab => (window.location.hash === HASH.compare ? 'compare' : window.location.hash === HASH.models ? 'models' : 'chat');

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

  // 효과음: 첫 클릭 때 소리를 켤 준비를 하고, 버튼을 누를 때 소리를 냅니다.
  useEffect(() => attachSound(), []);

  useEffect(() => {
    const names: Record<Tab, string> = { chat: '채팅', compare: '모델 비교', models: '모델 안내' };
    document.title = `${names[tab]} | qook LLM`;
  }, [tab]);

  useEffect(() => {
    fetchStatus()
      .then(setStatus)
      .catch((e: Error) => setStatusError(e.message));
  }, []);

  const go = (t: Tab) => {
    if (t !== tab) sound.play('navigate');
    window.location.hash = HASH[t];
    setTab(t);
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <IntroLoader
        ready={status !== null || statusError !== null}
        statusText={status ? `서비스 ${status.providers.filter((p) => p.configured).length}곳 연결됨` : '서버에 연결하지 못했습니다'}
      />
      <header>
        <div className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center gap-x-6 gap-y-2 px-4 pb-2 pt-5">
          <a href="#/" onClick={() => go('chat')} aria-label="qook LLM 플레이그라운드 홈" className="flex items-end leading-none">
            <span className="text-[2rem] font-bold tracking-[-0.06em]">qook</span>
            <span aria-hidden className="mb-[3px] ml-[3px] size-[6px] rounded-full bg-accent" />
            <span className="ml-1.5 self-start pt-0.5 text-[0.65rem] font-semibold tracking-[0.1em]">LLM</span>
          </a>
          <SoundToggle />
          <nav aria-label="화면" className="flex gap-6">
            {(
              [
                ['chat', '채팅'],
                ['compare', '모델 비교'],
                ['models', '모델 안내'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => go(id)}
                data-sound="none"
                aria-current={tab === id ? 'page' : undefined}
                className={`corners relative py-2 text-[14px] ${tab === id ? 'font-semibold text-ink' : 'text-muted hover:text-accent'}`}
              >
                {label}
                {tab === id && <span aria-hidden className="absolute -bottom-0.5 left-0 size-1 rounded-full bg-accent" />}
              </button>
            ))}
          </nav>
          {/* 연결 상태는 한 줄로 줄이고, 자세한 내용은 모델 안내 화면에서 봅니다. */}
          <button
            type="button"
            onClick={() => go('models')}
            data-sound="none"
            className="ml-auto flex items-center gap-2 text-[12px] text-muted hover:text-accent"
            aria-label="서비스 연결 상태, 모델 안내 열기"
          >
            {status && (
              <>
                <span aria-hidden className="flex gap-1">
                  {status.providers.map((p) => (
                    <span
                      key={p.id}
                      className="size-2 rounded-full border"
                      style={{ borderColor: providerColor(p.id), background: p.configured ? providerColor(p.id) : 'transparent' }}
                    />
                  ))}
                </span>
                <span>
                  서비스 {status.providers.filter((p) => p.configured).length}곳 연결됨
                  {status.providers.some((p) => !p.configured) && `, ${status.providers.filter((p) => !p.configured).length}곳 키 없음`}
                </span>
              </>
            )}
            {statusError && <span className="text-danger">{statusError}</span>}
          </button>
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
              className="w-56 border-0 border-b border-control bg-transparent px-0 py-1 focus:border-ink"
            />
          </div>
        )}
      </header>

      {tab === 'chat' ? <ChatPage status={status} /> : tab === 'compare' ? <ComparePage status={status} /> : <ModelsPage status={status} />}
    </div>
  );
}
