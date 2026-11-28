'use client';

import { AreaError } from '@/components/shell/AreaError';

/** 허브와, 영역 레이아웃 자체가 던진 오류(영역의 error.tsx는 자기 레이아웃을 감싸지 못한다) */

export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return <AreaError error={error} retry={retry} />;
}
