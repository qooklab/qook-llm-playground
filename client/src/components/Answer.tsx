import { useEffect, useRef, useState, type ReactNode } from 'react';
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

/** 답을 기다리는 동안 몇 초 지났는지 보여 줍니다. 느린 모델을 기다릴 때 멈춘 게 아님을 알려 줍니다. */
function Waiting() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <p className="caret text-muted">
      답변을 기다리는 중{seconds >= 3 && <span className="nums"> {seconds}초</span>}
      {seconds >= 8 && ', 답이 늦으면 다른 서비스로 넘어갑니다'}
    </p>
  );
}

/** 마크다운 답변. 표(회의록 추출 결과)가 잘 보이도록 GFM을 켭니다. */
export function Answer({ text, streaming }: { text: string; streaming?: boolean }) {
  if (!text && streaming) {
    return <Waiting />;
  }
  return (
    <div className={`answer ${streaming ? 'caret' : ''}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ pre: ({ children }) => <CodeBlock>{children}</CodeBlock> }}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
