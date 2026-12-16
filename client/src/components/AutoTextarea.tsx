import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react';

interface Props extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** 이 높이(px)까지만 늘어나고, 그 뒤로는 안에서 스크롤합니다. */
  maxHeight?: number;
}

/** 내용에 맞춰 높이가 늘어나는 입력 칸. 크기 조절 손잡이를 없애는 대신 알아서 커집니다. */
export function AutoTextarea({ maxHeight = 240, value, style, ...rest }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    const next = Math.min(el.scrollHeight, maxHeight);
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [value, maxHeight]);

  return <textarea ref={ref} value={value} style={style} {...rest} />;
}
