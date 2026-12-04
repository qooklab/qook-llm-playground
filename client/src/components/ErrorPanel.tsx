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
    <div role="alert" className="rounded-md border border-danger/40 bg-danger-soft px-4 py-3 text-[15px]">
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
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-md border border-danger/50 bg-surface px-3 py-1.5 text-[14px] font-semibold text-danger hover:bg-danger-soft"
        >
          {retryLabel}
        </button>
      )}
    </div>
  );
}
