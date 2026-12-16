import { useRef, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CopyButton } from './CopyButton';

/** 코드 블록 오른쪽 위에 복사 버튼을 붙입니다. */
function CodeBlock({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  return (
    <div className="relative">
      <pre ref={ref}>{children}</pre>
      <CopyButton label="코드 복사" getText={() => ref.current?.textContent ?? ''} className="absolute right-2 top-2" />
    </div>
  );
}

/** 마크다운 답변. 표(회의록 추출 결과)가 잘 보이도록 GFM을 켭니다. */
export function Answer({ text, streaming }: { text: string; streaming?: boolean }) {
  if (!text && streaming) {
    return <p className="caret text-muted">답변을 기다리는 중</p>;
  }
  return (
    <div className={`answer ${streaming ? 'caret' : ''}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ pre: ({ children }) => <CodeBlock>{children}</CodeBlock> }}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
