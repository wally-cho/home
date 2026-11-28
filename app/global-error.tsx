'use client';

import './globals.css';
import { AreaError } from '@/components/shell/AreaError';

/**
 * 루트 레이아웃까지 무너졌을 때. 루트 레이아웃을 대신하므로 html·body를 스스로 그리고
 * 전역 CSS를 직접 불러온다.
 */
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="ko">
      <body>
        <AreaError error={error} retry={retry} />
      </body>
    </html>
  );
}
