import { useState } from 'react';
import type { Conversation } from '../lib/history';

interface Props {
  conversations: Conversation[];
  currentId: string | null;
  busy: boolean;
  onOpen: (c: Conversation) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
}

const when = (ms: number) => new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** 지난 대화 목록: 검색, 열기, 이름 바꾸기, 삭제 */
export function HistoryList({ conversations, currentId, busy, onOpen, onDelete, onRename }: Props) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);

  const q = query.trim().toLowerCase();
  const shown = q
    ? conversations.filter(
        (c) => c.title.toLowerCase().includes(q) || c.turns.some((t) => t.question.toLowerCase().includes(q) || t.answer.toLowerCase().includes(q)),
      )
    : conversations;

  const commit = () => {
    if (editing) onRename(editing.id, editing.title);
    setEditing(null);
  };

  if (conversations.length === 0) {
    return <p className="text-[14px] text-muted">아직 저장된 대화가 없습니다. 답변을 받으면 자동으로 저장됩니다.</p>;
  }

  return (
    <div>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="대화 검색"
        aria-label="대화 검색"
        className="w-full border-0 border-b border-control bg-transparent px-0 py-1.5 text-[14px] placeholder:text-control focus:border-ink focus:outline-none"
      />
      {shown.length === 0 ? (
        <p className="mt-3 text-[14px] text-muted">검색어 "{query.trim()}"에 맞는 대화가 없습니다.</p>
      ) : (
        <ul className="divide-y divide-line">
          {shown.map((c) => (
            <li key={c.id} className={`relative py-2 pl-3 ${c.id === currentId ? 'before:absolute before:left-0 before:top-[1.05rem] before:size-1.5 before:rounded-full before:bg-accent' : ''}`}>
              {editing?.id === c.id ? (
                <input
                  autoFocus
                  value={editing.title}
                  onChange={(e) => setEditing({ id: c.id, title: e.target.value })}
                  onBlur={commit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) commit();
                    if (e.key === 'Escape') setEditing(null);
                  }}
                  aria-label="대화 이름"
                  className="w-full border-0 border-b border-ink bg-transparent px-0 py-0.5 text-[15px]"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => onOpen(c)}
                  disabled={busy}
                  aria-current={c.id === currentId ? 'true' : undefined}
                  className={`block w-full min-w-0 text-left hover:text-accent disabled:opacity-50 ${c.id === currentId ? 'font-semibold' : ''}`}
                >
                  <span className="block truncate text-[15px]">{c.title}</span>
                </button>
              )}
              <div className="row-meta mt-0.5 flex items-center gap-3 text-[12px] text-muted">
                <span className="mr-auto">
                  {when(c.updatedAt)}, 질문 {c.turns.length}개
                </span>
                <span className="row-actions flex gap-3">
                <button type="button" onClick={() => setEditing({ id: c.id, title: c.title })} disabled={busy} className="hover:text-ink disabled:opacity-50">
                  이름 바꾸기
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(c.id)}
                  disabled={busy}
                  aria-label={`${c.title} 대화 삭제`}
                  className="hover:text-danger disabled:opacity-50"
                >
                  삭제
                </button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[12px] text-muted">대화는 이 브라우저에만 저장되고 최근 50개까지 보관합니다.</p>
    </div>
  );
}
