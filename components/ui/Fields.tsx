'use client';

import { useId } from 'react';

/* 라벨 + 칸. 칸은 16px, 높이 48, --surface-2 바탕.
   16px 아래로 내리지 않는다 - iOS가 포커스 때 확대한다. */

type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'>;

export function TextField({
  label,
  error,
  className,
  id,
  ...rest
}: { label: string; error?: string | null } & InputProps) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <div className={'ui-field' + (className ? ' ' + className : '')}>
      <label htmlFor={fid}>{label}</label>
      <input id={fid} className="ui-input" aria-invalid={error ? true : undefined} {...rest} />
      {error && <p className="ui-field-error">{error}</p>}
    </div>
  );
}

/**
 * 월 입력. 값이 `YYYY-MM`이라 그대로 저장된다 - 손으로 형식을 맞춰 칠 일이 없다.
 * `clearable`이면 값이 있을 때만 `지우기`가 붙는다.
 */
export function MonthField({
  label,
  value,
  onChange,
  clearable,
  min,
  max,
  className,
  placeholder = '없음',
}: {
  label: string;
  value: string | null;
  onChange: (v: string | null) => void;
  clearable?: boolean;
  /** 비었을 때 보이는 말. 브라우저 기본(`----년 ---`)을 가린다 */
  placeholder?: string;
  min?: string;
  max?: string;
  className?: string;
}) {
  const fid = useId();
  return (
    <div className={'ui-field' + (className ? ' ' + className : '')}>
      <label htmlFor={fid}>{label}</label>
      <span className="ui-field-row">
        <span className={'ui-month-wrap' + (value ? '' : ' is-empty')}>
          <input
            id={fid}
            type="month"
            className="ui-input num"
            value={value ?? ''}
            min={min}
            max={max}
            onChange={(e) => onChange(e.target.value || null)}
          />
          {!value && (
            <span className="ui-month-ph" aria-hidden="true">
              {placeholder}
            </span>
          )}
        </span>
        {clearable && value && (
          <button
            type="button"
            className="ui-field-clear"
            onClick={() => onChange(null)}
            aria-label={`${label} 지우기`}
          >
            지우기
          </button>
        )}
      </span>
    </div>
  );
}

export function SelectField<V extends string | number>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: V;
  options: { value: V; label: string }[];
  onChange: (v: V) => void;
  className?: string;
}) {
  const fid = useId();
  return (
    <div className={'ui-field' + (className ? ' ' + className : '')}>
      <label htmlFor={fid}>{label}</label>
      <select
        id={fid}
        className="ui-input ui-select"
        value={String(value)}
        onChange={(e) => {
          const hit = options.find((o) => String(o.value) === e.target.value);
          if (hit) onChange(hit.value);
        }}
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
