import { AUTO_MODEL_ID, MODELS, PROVIDERS, type ProviderId } from '@qook/shared';
import type { Status } from '../lib/api';

interface Props {
  value: string;
  onChange: (id: string) => void;
  status: Status | null;
  /** 비교 모드처럼 자동을 허용하지 않을 때 false */
  allowAuto?: boolean;
  label: string;
  disabled?: boolean;
  id?: string;
}

/** 제공사별로 묶은 모델 선택 상자. 키가 없는 제공사의 모델은 고를 수 없게 표시합니다. */
export function ModelSelect({ value, onChange, status, allowAuto = true, label, disabled, id }: Props) {
  const configured = (p: ProviderId) => status?.providers.find((x) => x.id === p)?.configured ?? false;
  const providers = Object.values(PROVIDERS);
  return (
    <label className="inline-flex min-w-0 flex-col gap-1 text-[13px] text-muted">
      <span>{label}</span>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 max-w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-[15px] text-ink disabled:opacity-60"
      >
        {allowAuto && <option value={AUTO_MODEL_ID}>자동 (실패하면 다른 제공사로 전환)</option>}
        {providers.map((p) => (
          <optgroup key={p.id} label={configured(p.id) ? p.name : `${p.name} — 키 없음`}>
            {MODELS.filter((m) => m.provider === p.id).map((m) => (
              <option key={m.id} value={m.id} disabled={!configured(p.id)}>
                {m.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
