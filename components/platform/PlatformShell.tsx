'use client';

import { ToastProvider } from '../ui/Toast';
import { QuickProvider } from '../shell/quick';
import { useRefreshOnNewDay } from '../shell/newDay';

/** 영역 밖 화면(허브·서비스 설정)의 뼈대 - 토스트와 빠른 실행 등록부 */
export function PlatformShell({ children }: { children: React.ReactNode }) {
  // 허브도 밤새 열려 있다. 날이 바뀌면 카드를 다시 읽는다
  useRefreshOnNewDay();
  return (
    <ToastProvider>
      <QuickProvider>
        <div className="area-body">{children}</div>
      </QuickProvider>
    </ToastProvider>
  );
}
