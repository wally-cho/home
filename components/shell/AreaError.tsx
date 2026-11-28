'use client';

import { useEffect } from 'react';

/**
 * 오류 화면. 카드 안 한 줄과 다시 시도.
 * `retry`는 다시 읽어서 그린다(`reset`은 실패한 결과를 다시 그릴 뿐이라 일시적인 DB 오류에서
 * 빠져나오지 못한다). 오류는 콘솔에 남긴다 - 운영에서는 digest로 서버 로그를 찾는다.
 */
export function AreaError({
  error,
  retry,
}: {
  error?: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    if (error) console.error(error);
  }, [error]);
  return (
    <main className="ui-screen">
      <div className="ui-card ui-empty">
        <p>불러오지 못했습니다</p>
        <button type="button" className="ui-btn is-secondary is-sm" onClick={() => retry()}>
          다시 시도
        </button>
      </div>
    </main>
  );
}
