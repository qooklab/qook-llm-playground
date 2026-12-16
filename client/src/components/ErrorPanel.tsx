import { findModel, modelDisplayName, type AttemptRecord } from '@qook/shared';
import { ERROR_CLASS_LABEL } from '../lib/api';

interface Props {
  message: string;
  attempts?: AttemptRecord[];
  onRetry?: () => void;
  retryLabel?: string;
  title?: string;
}

/** 실패를 설명하고 다시 시도할 방법을 주는 패널 */
export function ErrorPanel({ message, attempts = [], onRetry, retryLabel = '다시 시도', title = '응답을 받지 못했습니다' }: Props) {
  return (
    <div role="alert" className="border-l-2 border-danger bg-danger-soft px-4 py-3 text-[15px]">
      <p className="font-semibold text-danger">{title}</p>
      <p className="mt-1 break-words">{message}</p>
      {attempts.length > 1 && (
        <ul className="mt-2 space-y-0.5 text-[13px] text-muted">
          {attempts.map((a, i) => (
            <li key={i}>
              {(() => {
                const m = findModel(`${a.provider}/${a.model}`);
                return m ? modelDisplayName(m) : `${a.provider}/${a.model}`;
              })()}
              :{' '}
              {ERROR_CLASS_LABEL[a.errorClass] ?? a.errorClass}
              {a.status ? ` (${a.status})` : ''}
            </li>
          ))}
        </ul>
      )}
      {attempts.some((a) => a.errorClass === 'billing' && a.provider === 'gemini') && (
        <p className="mt-2 text-[14px]">
          Gemini 키가 결제가 연결된 Google 프로젝트에 있어 무료 한도가 적용되지 않았습니다. 결제를 연결하지 않은 새 프로젝트에서 키를 다시 만들면 무료로 쓸 수
          있습니다.{' '}
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className="underline underline-offset-2">
            키 다시 만들기
          </a>
        </p>
      )}
      {attempts.some((a) => a.errorClass === 'not_found') && (
        <p className="mt-2 text-[14px]">이 계정에서 쓸 수 없는 모델입니다. 다른 모델을 골라 보세요.</p>
      )}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-full border border-danger/50 bg-transparent px-3 py-1.5 text-[14px] font-semibold text-danger hover:bg-danger-soft"
        >
          {retryLabel}
        </button>
      )}
    </div>
  );
}
