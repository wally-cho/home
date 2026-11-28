'use client';

import { useId } from 'react';

/** 토글. 왼쪽 글자가 곧 이름이다(`aria-labelledby`). 둘째 줄 설명은 두지 않는다 */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: React.ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={'ui-switch-row' + (className ? ' ' + className : '')}>
      <span id={id}>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        disabled={disabled}
        className="ui-switch"
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}
