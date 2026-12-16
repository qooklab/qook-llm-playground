// 시작 화면입니다. 어두운 화면에 로고와 빨간 점이 뜨고, 서비스 연결을 확인하는 동안 숫자가 올라갑니다.
// 숫자는 실제 준비 상태를 따릅니다. 서버가 응답하기 전에는 90에서 멈추고, 응답이 오면 100이 됩니다.
// 브라우저를 여는 동안 한 번만 보이고, 누르거나 키를 누르면 바로 넘어갑니다.
// "움직임 줄이기"를 켜 둔 기기에서는 보이지 않습니다.

import { useEffect, useRef, useState } from 'react';

const SEEN_KEY = 'qook.intro.seen';
/** 숫자가 0에서 100까지 올라가는 가장 짧은 시간 */
const MIN_MS = 900;

function shouldShow(): boolean {
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    return sessionStorage.getItem(SEEN_KEY) !== '1';
  } catch {
    return false;
  }
}

interface Props {
  /** 서버 상태를 받았는지 (실패해도 true) */
  ready: boolean;
  /** 오른쪽 아래에 보여 줄 한 줄. 예: '서비스 4곳 연결됨' */
  statusText: string;
}

export function IntroLoader({ ready, statusText }: Props) {
  const [visible, setVisible] = useState(shouldShow);
  const [leaving, setLeaving] = useState(false);
  const [percent, setPercent] = useState(0);
  const readyRef = useRef(ready);
  readyRef.current = ready;

  useEffect(() => {
    if (!visible) return;
    try {
      sessionStorage.setItem(SEEN_KEY, '1');
    } catch {
      /* 저장할 수 없으면 다음에도 보일 뿐입니다 */
    }
    const started = performance.now();
    let frame = 0;
    const tick = () => {
      const byTime = Math.min(100, ((performance.now() - started) / MIN_MS) * 100);
      const next = Math.floor(readyRef.current ? byTime : Math.min(byTime, 90));
      setPercent(next);
      if (next < 100) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [visible]);

  // 100이 되면 잠깐 머문 뒤 위로 걷힙니다.
  useEffect(() => {
    if (!visible || percent < 100 || leaving) return;
    const hold = window.setTimeout(() => setLeaving(true), 260);
    return () => window.clearTimeout(hold);
  }, [visible, percent, leaving]);

  useEffect(() => {
    if (!leaving) return;
    const done = window.setTimeout(() => setVisible(false), 620);
    return () => window.clearTimeout(done);
  }, [leaving]);

  // 누르거나 키를 누르면 바로 넘어갑니다.
  useEffect(() => {
    if (!visible) return;
    const skip = () => setLeaving(true);
    window.addEventListener('keydown', skip);
    window.addEventListener('pointerdown', skip);
    return () => {
      window.removeEventListener('keydown', skip);
      window.removeEventListener('pointerdown', skip);
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div className={`intro ${leaving ? 'is-leaving' : ''}`} role="status" aria-label="qook LLM 플레이그라운드를 여는 중">
      <span className="intro-corner left-6 top-5 sm:left-10 sm:top-6">무엇이든 물어보세요.</span>
      <div className="intro-mark" aria-hidden>
        <span className="intro-word">qook</span>
        <span className="intro-dot" />
        <span className="intro-sub">LLM</span>
      </div>
      <span className="intro-corner nums bottom-5 left-6 sm:bottom-6 sm:left-10">{String(percent).padStart(3, '0')} %</span>
      <span className="intro-corner bottom-5 right-6 text-right sm:bottom-6 sm:right-10">{percent < 100 ? '서비스 연결 확인 중' : statusText}</span>
    </div>
  );
}
