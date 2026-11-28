import { Suspense } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import {
  byDayOf,
  getEvents,
  getSources,
  needsSync,
  syncAll,
  yearWindow,
  type SourceRow,
} from '@/lib/calendar';
import { MONTH_COOKIE, pickYm, today } from '@/lib/month';
import { ScheduleScreen } from '@/components/ScheduleScreen';

export const dynamic = 'force-dynamic';

export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ m?: string }>;
}) {
  // 허용 목록에 있는지 요청마다 확인한다. 목록에서 빠지면 다음 요청부터 막힌다
  if (!(await currentUser())) redirect('/login');

  const todayYmd = today().ymd;
  const { m } = await searchParams;
  // 월은 가계부와 같은 쿠키를 공유한다. 영역을 오가도 같은 달을 본다
  const ym = pickYm(m, (await cookies()).get(MONTH_COOKIE)?.value);
  const sources = await getSources();
  const cached = await screenData(ym, todayYmd, sources);

  // 배치를 만들지 않는다. 화면을 열 때 24시간이 지났거나 채워둔 두 해 밖을 보고 있으면
  // 그때 가져온다. 가져오는 동안 흰 화면을 두지 않는다 - 지금 있는 일정을 먼저 보내고
  // (돌아가는 새로고침 아이콘과 함께) 다 가져오면 그 자리를 새 것으로 갈아끼운다
  const { year } = yearWindow(ym);
  if (!needsSync(sources, year)) return <ScheduleScreen {...cached} />;

  return (
    <Suspense fallback={<ScheduleScreen {...cached} syncing />}>
      <Synced ym={ym} todayYmd={todayYmd} year={year} sources={sources} />
    </Suspense>
  );
}

async function screenData(ym: string, todayYmd: string, sources: SourceRow[]) {
  const events = await getEvents(ym);
  return { ym, todayYmd, sources, byDay: Object.fromEntries(byDayOf(events, ym)) };
}

async function Synced({
  ym,
  todayYmd,
  year,
  sources,
}: {
  ym: string;
  todayYmd: string;
  year: string;
  sources: SourceRow[];
}) {
  await syncAll(sources, year);
  return <ScheduleScreen {...await screenData(ym, todayYmd, await getSources())} />;
}
