import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** 마크다운 답변. 표(회의록 추출 결과)가 잘 보이도록 GFM을 켭니다. */
export function Answer({ text, streaming }: { text: string; streaming?: boolean }) {
  if (!text && streaming) {
    return <p className="caret text-muted">답변을 기다리는 중</p>;
  }
  return (
    <div className={`answer ${streaming ? 'caret' : ''}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  );
}
