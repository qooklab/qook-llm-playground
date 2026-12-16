import { useEffect, useRef, useState } from 'react';

/**
 * 글을 클립보드에 복사합니다. 휴대폰에서 http 주소(예: 192.168.x.x)로 접속하면
 * 브라우저의 클립보드 API를 쓸 수 없어서, 그때는 옛 방식(execCommand)으로 복사합니다.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 아래 방식으로 다시 시도 */
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

interface Props {
  getText: () => string;
  label?: string;
  className?: string;
}

/** 누르면 복사하고, 잠깐 "복사됨"으로 바뀌는 버튼 */
export function CopyButton({ getText, label = '복사', className = '' }: Props) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <button
      type="button"
      onClick={async () => {
        const ok = await copyText(getText());
        setState(ok ? 'done' : 'failed');
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setState('idle'), 1600);
      }}
      className={`rounded-full border border-control bg-paper px-3 py-0.5 text-[13px] hover:border-ink ${className}`}
    >
      <span aria-live="polite">{state === 'done' ? '복사됨' : state === 'failed' ? '복사하지 못했습니다' : label}</span>
    </button>
  );
}
