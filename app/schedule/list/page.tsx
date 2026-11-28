import { redirect } from 'next/navigation';
import { isYm } from '@/lib/month';

/**
 * 목록은 일정 화면에 합쳤다(고른 날부터 그 달 끝까지). 저장해 둔 주소가 깨지지 않게 보낸다.
 * 허용 목록 검사는 받는 쪽(`/schedule`)이 한다.
 */
export default async function ScheduleListPage({
  searchParams,
}: {
  searchParams: Promise<{ m?: string }>;
}) {
  const { m } = await searchParams;
  redirect(isYm(m) ? `/schedule?m=${m}` : '/schedule');
}
