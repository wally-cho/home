'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { today } from '@/lib/month';

/**
 * 날이 바뀐 뒤 돌아오면 화면을 다시 읽는다. 홈 화면 앱은 밤새 열려 있다 - 레이아웃은 탭을 옮겨도
 * 다시 그려지지 않아서, 아침에 연 앱의 결론·`오늘`·이번 달이 어제(1일이면 지난달)에 머문다.
 * 화면으로 돌아온 순간(보이게 됨, 포커스) KST 날짜를 다시 재서 다르면 `router.refresh()`.
 */
export function useRefreshOnNewDay() {
  const router = useRouter();
  const day = useRef<string | null>(null);
  useEffect(() => {
    day.current = today().ymd;
    const check = () => {
      if (document.visibilityState === 'hidden') return;
      const now = today().ymd;
      if (now === day.current) return;
      day.current = now;
      router.refresh();
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [router]);
}
