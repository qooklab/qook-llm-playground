// 모델 비교 결과와 평가 메모를 이 브라우저의 localStorage에 저장합니다.
// 서버에는 저장하지 않으므로 다른 기기에서는 보이지 않습니다.

import type { RouteInfo } from './api';

export type Verdict = 'left' | 'right' | 'tie';

export interface SavedSide {
  model: string;
  state: 'done' | 'error';
  answer: string;
  route?: RouteInfo | null;
  elapsedMs?: number;
  firstTokenMs?: number;
  error?: string;
}

export interface Comparison {
  id: string;
  prompt: string;
  updatedAt: number;
  left: SavedSide;
  right: SavedSide;
  /** 어느 쪽 답이 더 나았는지 */
  verdict?: Verdict;
  /** 그렇게 본 이유 */
  note?: string;
}

const KEY = 'qook.comparisons.v1';
const PAIR_KEY = 'qook.comparePair.v1';
export const MAX_COMPARISONS = 30;

function isComparison(v: unknown): v is Comparison {
  const c = v as Comparison;
  return !!c && typeof c.id === 'string' && typeof c.prompt === 'string' && typeof c.updatedAt === 'number' && !!c.left && !!c.right;
}

export function loadComparisons(): Comparison[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isComparison).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function write(list: Comparison[]): Comparison[] {
  let next = list.slice(0, MAX_COMPARISONS);
  // 저장 공간이 모자라면 오래된 것부터 줄여 가며 다시 시도합니다.
  while (true) {
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    } catch {
      if (next.length <= 1) return next;
      next = next.slice(0, next.length - 1);
    }
  }
}

export function saveComparison(comparison: Comparison): Comparison[] {
  return write([comparison, ...loadComparisons().filter((c) => c.id !== comparison.id)]);
}

export function deleteComparison(id: string): Comparison[] {
  return write(loadComparisons().filter((c) => c.id !== id));
}

/** 마지막으로 고른 왼쪽·오른쪽 모델 */
export function loadPair(): { left: string; right: string } | null {
  try {
    const p = JSON.parse(localStorage.getItem(PAIR_KEY) ?? 'null') as { left?: unknown; right?: unknown } | null;
    return p && typeof p.left === 'string' && typeof p.right === 'string' ? { left: p.left, right: p.right } : null;
  } catch {
    return null;
  }
}

export function savePair(left: string, right: string): void {
  try {
    localStorage.setItem(PAIR_KEY, JSON.stringify({ left, right }));
  } catch {
    /* 저장할 수 없는 환경이면 무시 */
  }
}
