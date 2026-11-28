'use client';

import { AreaError } from '@/components/shell/AreaError';

export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return <AreaError error={error} retry={retry} />;
}
