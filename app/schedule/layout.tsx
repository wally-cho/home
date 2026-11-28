import type { Metadata } from 'next';
import { SCHEDULE } from '@/lib/areas';
import { AreaLayout } from '@/components/shell/AreaLayout';

export const metadata: Metadata = { title: SCHEDULE.name };

/** 일정 영역의 뼈대. 조회만 하는 영역이라 빠른 실행이 없고, 탭이 하나라 하단 네비가 없다 */
export default function ScheduleLayout({ children }: { children: React.ReactNode }) {
  return <AreaLayout slug={SCHEDULE.slug}>{children}</AreaLayout>;
}
