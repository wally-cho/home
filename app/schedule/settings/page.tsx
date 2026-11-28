import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { getSources } from '@/lib/calendar';
import { ScheduleSettingsScreen, type GoogleResult } from '@/components/ScheduleSettingsScreen';

export const dynamic = 'force-dynamic';

const RESULTS: GoogleResult[] = ['ok', 'denied', 'fail'];

export default async function ScheduleSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ cal?: string }>;
}) {
  // 허용 목록에 있는지 요청마다 확인한다. 목록에서 빠지면 다음 요청부터 막힌다
  if (!(await currentUser())) redirect('/login');

  // 구글 동의 화면에서 돌아오면 결과가 `?cal=`로 붙어 온다
  const { cal } = await searchParams;
  const google = RESULTS.find((r) => r === cal) ?? null;

  return <ScheduleSettingsScreen sources={await getSources()} google={google} />;
}
