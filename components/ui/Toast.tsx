'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

/* 삭제는 확인 모달 없이 지우고 5초간 되돌리기를 띄운다.
   토스트는 한 번에 하나다. 새 것이 오면 앞의 타이머를 지운다 - 안 지우면 앞 타이머가
   새 토스트를 일찍 걷어간다. 시트가 열려 있으면 화면 위쪽에 뜬다(CSS, body.sheet-open) -
   아래에 뜨면 시트의 입력칸을 덮는다. */

/** `action`은 버튼 하나(기본 `되돌리기`). `label`로 글자를 바꾼다(`고치기`) */
export type ShowToast = (msg: string, action?: () => void, label?: string) => void;

export const TOAST_MS = 5000;

const ToastCtx = createContext<ShowToast>(() => {});

/** `const toast = useToast(); toast('지웠습니다', () => restore())` */
export const useToast = () => useContext(ToastCtx);

type State = { msg: string; undo?: () => void; label: string; key: number } | null;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>(null);
  const timer = useRef<number | undefined>(undefined);
  const seq = useRef(0);

  const show = useCallback<ShowToast>((msg, undo, label = '되돌리기') => {
    window.clearTimeout(timer.current);
    seq.current += 1;
    setState({ msg, undo, label, key: seq.current });
    timer.current = window.setTimeout(() => setState(null), TOAST_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <ToastCtx.Provider value={show}>
      {children}
      {/* live region은 늘 DOM에 있어야 읽힌다. 내용만 바꾼다 */}
      <div className="ui-toast-region" role="status" aria-live="polite">
        {state && (
          <div className="ui-toast" key={state.key}>
            <span>{state.msg}</span>
            {state.undo && (
              <button
                type="button"
                onClick={() => {
                  window.clearTimeout(timer.current);
                  state.undo?.();
                  setState(null);
                }}
              >
                {state.label}
              </button>
            )}
          </div>
        )}
      </div>
    </ToastCtx.Provider>
  );
}
