'use client';

import { useEffect, useRef } from 'react';

export type KeypadKey =
  '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '00' | 'del' | 'clear';

const KEYS: KeypadKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'del'];

/** ⌫를 이만큼 누르고 있으면 전부 지운다 */
export const LONG_PRESS_MS = 500;

/**
 * 3 x 4 숫자 키패드. ⌫는 탭하면 한 자리, 길게 누르면 전부(`clear`).
 * 시스템 키보드를 쓰지 않는다 - 올라오면 시트의 절반을 가리고, 금액에 필요 없는 키가 많다.
 */
export function Keypad({ onKey }: { onKey: (k: KeypadKey) => void }) {
  const timer = useRef<number | undefined>(undefined);
  const longFired = useRef(false);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const cancel = () => window.clearTimeout(timer.current);

  return (
    <div className="ui-keypad">
      {KEYS.map((k) =>
        k === 'del' ? (
          <button
            key={k}
            type="button"
            className="ui-key"
            aria-label="지우기"
            onPointerDown={() => {
              longFired.current = false;
              cancel();
              timer.current = window.setTimeout(() => {
                longFired.current = true;
                onKey('clear');
              }, LONG_PRESS_MS);
            }}
            onPointerUp={cancel}
            onPointerLeave={cancel}
            onPointerCancel={cancel}
            onContextMenu={(e) => e.preventDefault()}
            onClick={() => {
              cancel();
              if (longFired.current) {
                longFired.current = false;
                return;
              }
              onKey('del');
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 6h11v12H9l-6-6z M12.5 9.5l5 5M17.5 9.5l-5 5" />
            </svg>
          </button>
        ) : (
          <button key={k} type="button" className="ui-key num" onClick={() => onKey(k)}>
            {k}
          </button>
        ),
      )}
    </div>
  );
}
