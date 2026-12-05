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
import { BIRTHDAY_COOKIE } from '@/lib/schedule-filter';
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
  const jar = await cookies();
  // 월은 가계부와 같은 쿠키를 공유한다. 영역을 오가도 같은 달을 본다
  const ym = pickYm(m, jar.get(MONTH_COOKIE)?.value);
  // 생일 빼기는 이 기기의 쿠키다. 서버가 읽어 이미 뺀 모양으로 그린다 - 첫 화면이 깜빡이지 않게
  const hideBirthdays = jar.get(BIRTHDAY_COOKIE)?.value === '1';
  const sources = await getSources();
  const cached = await screenData(ym, todayYmd, sources, hideBirthdays);

  // 평소에는 틱이 매시 정각에 가져온다(lib/calendar.ts의 syncCalendarsOnTick). 화면을 열 때 24시간이
  // 지났거나(틱이 없을 때의 폴백) 채워둔 두 해 밖을 보고 있으면 그때 가져온다. 가져오는 동안 흰 화면을 두지 않는다 - 지금 있는 일정을 먼저 보내고
  // (돌아가는 새로고침 아이콘과 함께) 다 가져오면 그 자리를 새 것으로 갈아끼운다
  const { year } = yearWindow(ym);
  if (!needsSync(sources, year)) return <ScheduleScreen {...cached} />;

  return (
    <Suspense fallback={<ScheduleScreen {...cached} syncing />}>
      <Synced
        ym={ym}
        todayYmd={todayYmd}
        year={year}
        sources={sources}
        hideBirthdays={hideBirthdays}
      />
    </Suspense>
  );
}

async function screenData(
  ym: string,
  todayYmd: string,
  sources: SourceRow[],
  hideBirthdays: boolean,
) {
  const events = await getEvents(ym);
  return { ym, todayYmd, sources, byDay: Object.fromEntries(byDayOf(events, ym)), hideBirthdays };
}

async function Synced({
  ym,
  todayYmd,
  year,
  sources,
  hideBirthdays,
}: {
  ym: string;
  todayYmd: string;
  year: string;
  sources: SourceRow[];
  hideBirthdays: boolean;
}) {
  await syncAll(sources, year);
  return (
    <ScheduleScreen {...await screenData(ym, todayYmd, await getSources(), hideBirthdays)} />
  );
}
