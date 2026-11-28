'use client';

import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import { MONTH_COOKIE, isYm, today } from '@/lib/month';

/**
 * 월 쿠키는 1시간 산다. 영역 화면을 열 때마다 연장한다.
 * 오래 살면 어제 10월을 보고 닫은 것이 오늘 가계부를 10월로 열어 결론이 틀린 달을 말한다
 */
export const MONTH_COOKIE_SECONDS = 3600;

/**
 * 쿠키에 보고 있는 월을 적는다. 서버 컴포넌트가 다음 요청에 읽는다.
 * https에서는 `secure`를 붙인다. 로컬 dev(http://localhost)에서 붙이면 브라우저가 쿠키를 버린다
 */
export function rememberMonth(ym: string) {
  const secure = location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `${MONTH_COOKIE}=${ym}; path=/; max-age=${MONTH_COOKIE_SECONDS}; samesite=lax${secure}`;
}

/** 브라우저의 월 쿠키. 없거나(만료) 형식이 틀리면 null */
export function readMonthCookie(): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${MONTH_COOKIE}=([^;]*)`));
  return m && isYm(m[1]) ? m[1] : null;
}

const noSubscribe = () => () => {};

/**
 * 셸이 보는 달. 서버의 `pickYm`과 같은 순서로 같은 원본을 읽는다 - URL의 `?m=`, 없으면 쿠키,
 * 그것도 없으면 이번 달. 셸이 따로 기억하지 않는다: 쿠키가 1시간 지나 사라지면 서버는 이번 달을
 * 그리는데, 셸이 옛 달을 기억해 두면 상단 바와 `[+]`가 옛 달을 말하고 그 달을 쿠키에 되살린다.
 *
 * 처음 그릴 때(하이드레이션)는 서버가 읽은 값(`serverYm`)을 쓰고, 그 뒤로는 렌더마다 쿠키를 읽는다.
 */
export function useResolvedMonth(param: string | null, serverYm: string): string {
  const cookie = useSyncExternalStore(noSubscribe, readMonthCookie, () => serverYm);
  return isYm(param) ? param : (cookie ?? today().ym);
}

/** 영역 셸이 보고 있는 달. 영역 밖(허브·서비스 설정)이면 null */
export const MonthCtx = createContext<string | null>(null);
export const useShellMonth = () => useContext(MonthCtx);

/**
 * 지금 화면 그대로 달만 바꾼다. 월은 한 영역 안에서 화면 전체가 하나를 공유한다 -
 * 쿠키에 적어두면 다른 탭으로 옮겨가도 같은 달이 열린다. URL의 `?m=`이 쿠키보다 우선이다.
 *
 * `replace`로 바꾼다. push면 달을 넘길 때마다 history가 쌓여, 뒤로 가기가 지나온 달을 하나씩
 * 되밟느라 화면을 떠나지 못한다.
 */
export function useGoMonth() {
  const router = useRouter();
  const pathname = usePathname();
  return useCallback(
    (ym: string) => {
      rememberMonth(ym);
      router.replace(`${pathname}?m=${ym}`);
    },
    [router, pathname],
  );
}
