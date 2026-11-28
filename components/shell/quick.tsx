'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';

/**
 * 빠른 실행 등록부. 영역 표의 `quick.sheet` 키 → 그 시트를 여는 함수.
 *
 * 시트(기록 시트 같은 것)는 자기 호스트가 마운트될 때 키로 자신을 등록하고, 셸의 `[+]`와
 * 허브의 빠른 실행 줄은 키로 연다. 셸은 어느 영역의 시트인지 모른다 - 영역을 붙여도
 * 셸을 고치지 않는다.
 */
type Registry = {
  register: (key: string, open: () => void) => () => void;
  open: (key: string) => void;
};

const Ctx = createContext<Registry>({ register: () => () => {}, open: () => {} });

export const useQuick = () => useContext(Ctx);

export function QuickProvider({ children }: { children: React.ReactNode }) {
  const map = useRef(new Map<string, () => void>());
  const register = useCallback((key: string, open: () => void) => {
    map.current.set(key, open);
    return () => {
      if (map.current.get(key) === open) map.current.delete(key);
    };
  }, []);
  const open = useCallback((key: string) => map.current.get(key)?.(), []);
  const value = useMemo(() => ({ register, open }), [register, open]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** 시트 호스트가 자기 키로 여는 함수를 등록한다 */
export function useRegisterQuick(key: string, open: () => void) {
  const { register } = useQuick();
  useEffect(() => register(key, open), [register, key, open]);
}
