import { SettingsBar } from '@/components/shell/SettingsBar';
import { ScreenSkeleton } from '@/components/ui/Skeleton';

export default function Loading() {
  return (
    <>
      <SettingsBar title="서비스 설정" />
      <ScreenSkeleton hero={0} rows={3} />
    </>
  );
}
