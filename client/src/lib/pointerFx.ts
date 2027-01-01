// 마우스를 따라 반응하는 작은 효과입니다 (metic.studio의 느낌을 참고해 새로 썼습니다).
//   - 자석: data-magnet이 붙은 요소가 마우스 쪽으로 살짝 끌려옵니다.
// 마우스가 있는 기기에서만 움직이고, 터치 기기와 "움직임 줄이기" 설정에서는 아무것도 하지 않습니다.
// 실제 이동은 index.css의 [data-magnet] 규칙이 --mgx, --mgy 값을 읽어서 합니다.

/** 끌려오는 정도(마우스와 중심 사이 거리의 몇 배)와 최대 이동 거리(px) */
const DEFAULT_PULL = 0.28;
const MAX_SHIFT = 9;

const clamp = (v: number) => Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, v));

export function installMagnet(): () => void {
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  let current: HTMLElement | null = null;
  /** 끌려오기 전의 중심. 움직인 뒤의 위치로 다시 재면 떨리므로 올라왔을 때 한 번만 잽니다. */
  let centerX = 0;
  let centerY = 0;

  const release = () => {
    if (!current) return;
    current.style.removeProperty('--mgx');
    current.style.removeProperty('--mgy');
    current = null;
  };

  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || !fine.matches || calm.matches) {
      release();
      return;
    }
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-magnet]') : null;
    if (el !== current) release();
    if (!el || el.matches(':disabled')) return;
    if (!current) {
      const r = el.getBoundingClientRect();
      centerX = r.left + r.width / 2;
      centerY = r.top + r.height / 2;
      current = el;
    }
    const pull = Number(el.dataset.magnet) || DEFAULT_PULL;
    el.style.setProperty('--mgx', `${clamp((e.clientX - centerX) * pull).toFixed(1)}px`);
    el.style.setProperty('--mgy', `${clamp((e.clientY - centerY) * pull).toFixed(1)}px`);
  };

  document.addEventListener('pointermove', onMove, { passive: true });
  document.documentElement.addEventListener('mouseleave', release);
  window.addEventListener('scroll', release, { passive: true, capture: true });
  window.addEventListener('resize', release);
  return () => {
    release();
    document.removeEventListener('pointermove', onMove);
    document.documentElement.removeEventListener('mouseleave', release);
    window.removeEventListener('scroll', release, { capture: true });
    window.removeEventListener('resize', release);
  };
}
