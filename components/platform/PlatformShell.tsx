'use client';

import { useEffect } from 'react';
import { ToastProvider } from '../ui/Toast';
import { QuickProvider } from '../shell/quick';
import { useRefreshOnNewDay } from '../shell/newDay';
import { resyncPush } from './push-client';

/** 영역 밖 화면(허브·서비스 설정)의 뼈대 - 토스트와 빠른 실행 등록부 */
export function PlatformShell({ children }: { children: React.ReactNode }) {
  // 허브도 밤새 열려 있다. 날이 바뀌면 카드를 다시 읽는다
  useRefreshOnNewDay();
  // 알림을 받는 기기면 앱을 열 때마다 구독을 서버에 다시 맞춘다(권한은 묻지 않는다)
  useEffect(() => {
    void resyncPush();
  }, []);
  return (
    <ToastProvider>
      <QuickProvider>
        <div className="area-body">{children}</div>
      </QuickProvider>
    </ToastProvider>
  );
}
