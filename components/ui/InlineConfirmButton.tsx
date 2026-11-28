'use client';

import { useEffect, useRef, useState } from 'react';

export const CONFIRM_MS = 3000;

/**
 * 되돌릴 수 없는 동작(캘린더 연결 해제)만 이것을 쓴다.
 * 첫 탭에 같은 자리에서 `정말 ...`로 바뀌고, 3초 안에 다시 누르면 실행한다.
 * 모달을 띄우지 않는다 - 되돌릴 수 있는 삭제는 그냥 지우고 되돌리기를 띄운다.
 */
export function InlineConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  disabled,
  className,
}: {
  label: string;
  confirmLabel: string;
  onConfirm: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <button
      type="button"
      disabled={disabled}
      className={'ui-confirm' + (armed ? ' is-armed' : '') + (className ? ' ' + className : '')}
      onClick={() => {
        window.clearTimeout(timer.current);
        if (armed) {
          setArmed(false);
          onConfirm();
          return;
        }
        setArmed(true);
        timer.current = window.setTimeout(() => setArmed(false), CONFIRM_MS);
      }}
    >
      {armed ? confirmLabel : label}
    </button>
  );
}
