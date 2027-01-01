// 자동 선택이 시도하는 순서를 노선도로 그립니다.
// 역 하나가 모델 하나이고, 역과 역 사이의 선은 다음 역(서비스)의 색을 띱니다.
// 넓은 화면에서는 가로로, 좁은 화면에서는 세로로 놓입니다.

import { useRef, type CSSProperties, type PointerEvent } from 'react';
import { findModel, PROVIDERS } from '@qook/shared';
import { providerColor } from '../lib/providers';

interface Props {
  /** 공개 모델 ID를 시도하는 순서대로 */
  ids: string[];
  /** 처음 나타날 때 노선이 출발역부터 한 번 그려집니다. */
  animate?: boolean;
}

/**
 * 역 이름. 서비스 이름이 바로 위에 있으므로 모델 이름 앞에 같은 낱말이 있으면 뺍니다
 * (예: 'Google Gemini' 아래의 'Gemini 3.5 Flash-Lite'는 '3.5 Flash-Lite').
 */
function stopName(label: string, providerName: string): string {
  const brand = providerName.split(' ').pop()!;
  const name = label.replace(' (미리보기)', '');
  return name.startsWith(`${brand} `) ? name.slice(brand.length + 1) : name;
}

export function RouteMap({ ids, animate }: Props) {
  const stops = ids.map((id) => findModel(id)).filter((m) => m !== undefined);
  if (stops.length === 0) return null;

  const frame = useRef<HTMLDivElement>(null);
  const tag = useRef<HTMLSpanElement>(null);

  /** 마우스를 올리면 십자선이 따라오고, 선이 지나는 역이 몇 번째 시도인지 알려 줍니다. */
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = frame.current;
    if (!el || e.pointerType !== 'mouse') return;
    const box = el.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    el.style.setProperty('--mx', `${x.toFixed(1)}px`);
    el.style.setProperty('--my', `${y.toFixed(1)}px`);
    // 가로 노선이면 좌우 위치로, 세로 노선이면 위아래 위치로 역을 찾습니다.
    const items = [...el.querySelectorAll<HTMLElement>('li')];
    const row = items.length > 1 && items[1].offsetTop === items[0].offsetTop;
    const index = items.findIndex((li) => {
      const r = li.getBoundingClientRect();
      return row ? e.clientX >= r.left && e.clientX < r.right : e.clientY >= r.top && e.clientY < r.bottom;
    });
    if (tag.current) tag.current.textContent = index >= 0 ? `${index + 1}번째 시도` : '';
    el.classList.toggle('is-on', index >= 0);
    el.classList.toggle('is-flipped', x > box.width - 96);
  };

  return (
    <div ref={frame} className="measure" onPointerMove={onMove} onPointerLeave={() => frame.current?.classList.remove('is-on')}>
    <ol className={`route-map flex flex-col md:flex-row ${animate ? 'route-animate' : ''}`} aria-label="자동 선택이 시도하는 순서">
      {stops.map((m, i) => {
        const next = stops[i + 1];
        const color = providerColor(m.provider);
        return (
          <li
            key={m.id}
            className={`flex min-w-0 gap-3 md:flex-col md:gap-2.5 ${next ? 'md:flex-1' : ''}`}
            style={{ '--i': i } as CSSProperties}
          >
            <div className="flex flex-col items-center md:flex-row" aria-hidden>
              {/* 출발역은 채운 원, 나머지는 빈 원 */}
              <span
                className="route-stop size-[15px] shrink-0 rounded-full border-[3.5px]"
                style={{ borderColor: color, background: i === 0 ? color : 'var(--paper)' }}
              />
              {next && (
                <span className="route-seg min-h-5 w-[3.5px] flex-1 md:h-[3.5px] md:min-h-0 md:w-auto" style={{ background: providerColor(next.provider) }} />
              )}
            </div>
            <div className="route-label min-w-0 pb-3 md:pb-0 md:pr-3">
              {/* 노선 이름(서비스)을 위에, 역 이름(모델)을 아래에 둡니다. */}
              <span className="block text-[12px] leading-snug text-muted">{PROVIDERS[m.provider].name}</span>
              <span className="block text-[14px] font-semibold leading-tight md:text-[13px] lg:text-[14px]">{stopName(m.label, PROVIDERS[m.provider].name)}</span>
            </div>
          </li>
        );
      })}
    </ol>
      <span className="measure-line measure-line-h" aria-hidden />
      <span className="measure-line measure-line-v" aria-hidden />
      <span ref={tag} className="measure-tag" aria-hidden />
    </div>
  );
}
