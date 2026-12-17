// 대화 기록을 이 브라우저의 localStorage에 저장합니다.
// 서버에는 아무것도 저장하지 않으므로, 다른 기기나 다른 브라우저에서는 보이지 않습니다.

import type { RouteInfo } from './api';

export interface SavedTurn {
  id: number;
  question: string;
  answer: string;
  /** 질문에 붙였던 사진 수. 사진 자체는 용량이 커서 저장하지 않습니다. */
  imageCount?: number;
  model: string;
  route?: RouteInfo | null;
  elapsedMs?: number;
}

export interface Conversation {
  id: string;
  title: string;
  updatedAt: number;
  /** 마지막으로 고른 모델 */
  model: string;
  /** 이 대화에 정해 둔 역할·말투 지시 (시스템 프롬프트) */
  system?: string;
  turns: SavedTurn[];
}

const KEY = 'qook.conversations.v1';
/** 저장해 두는 대화 수. 넘으면 오래된 것부터 지웁니다. */
export const MAX_CONVERSATIONS = 50;

function isConversation(v: unknown): v is Conversation {
  const c = v as Conversation;
  return !!c && typeof c.id === 'string' && typeof c.title === 'string' && typeof c.updatedAt === 'number' && Array.isArray(c.turns);
}

/** 저장된 대화를 최근 것부터 돌려줍니다. 읽을 수 없으면 빈 목록입니다. */
export function loadConversations(): Conversation[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isConversation).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function write(list: Conversation[]): Conversation[] {
  let next = list.slice(0, MAX_CONVERSATIONS);
  // 저장 공간이 모자라면 오래된 대화부터 줄여 가며 다시 시도합니다.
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

/** 대화를 저장(같은 id가 있으면 덮어쓰기)하고 새 목록을 돌려줍니다. */
export function saveConversation(conversation: Conversation): Conversation[] {
  const rest = loadConversations().filter((c) => c.id !== conversation.id);
  return write([conversation, ...rest]);
}

/** 대화 이름을 바꿉니다. 목록 순서(최근 순)는 그대로 둡니다. */
export function renameConversation(id: string, title: string): Conversation[] {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (!clean) return loadConversations();
  return write(loadConversations().map((c) => (c.id === id ? { ...c, title: clean.slice(0, 80) } : c)));
}

export function deleteConversation(id: string): Conversation[] {
  return write(loadConversations().filter((c) => c.id !== id));
}

/** crypto.randomUUID는 http(휴대폰에서 IP 주소로 접속)에서는 쓸 수 없어서 직접 만듭니다. */
export function newConversationId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function titleFrom(question: string): string {
  const oneLine = question.replace(/\s+/g, ' ').trim();
  return oneLine.length > 40 ? `${oneLine.slice(0, 40)}…` : oneLine;
}
