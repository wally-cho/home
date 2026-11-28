import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { getPlan, getUpcoming, totalsOf } from '@/lib/plan';
import { getEntries, spentOf, byDayOf, spentUntil } from '@/lib/entries';
import { daysInMonth, MONTH_COOKIE, pickYm, shiftYm, today } from '@/lib/month';
import { SummaryScreen } from '@/components/wallet/SummaryScreen';
import { yesterdayOf } from '@/components/wallet/dates';
import { SpendChart } from '@/components/SpendChart';

// 모든 페이지가 동적이다. DB를 읽으므로 프리렌더할 것이 없고
// CloudFront가 HTML을 캐시하지 않는다(CachingDisabled).
export const dynamic = 'force-dynamic';

/** 가계부 요약 `/wallet` */
export default async function WalletSummaryPage({
  searchParams,
}: {
  searchParams: Promise<{ m?: string }>;
}) {
  // 허용 목록에 있는지 요청마다 확인한다. 목록에서 빠지면 다음 요청부터 막힌다
  if (!(await currentUser())) redirect('/login');

  const t = today();
  const { m } = await searchParams;
  // 월은 화면 전체가 공유한다. URL이 우선이고, 없으면 쿠키다
  const ym = pickYm(m, (await cookies()).get(MONTH_COOKIE)?.value);
  const isThisMonth = ym === t.ym;

  // 1일에는 어제가 지난달이다. 최근 기록에 어제를 빠뜨리지 않으려고 지난달 기록도 읽는다
  const needPrev = isThisMonth && t.d === 1;
  const [groups, entries, lastMonthSame, prevEntries, upcoming] = await Promise.all([
    getPlan(ym),
    getEntries(ym),
    // 지난달 1일부터 같은 날짜까지. 지난달이 더 짧으면 말일까지(spentUntil이 자른다)
    isThisMonth ? spentUntil(shiftYm(ym, -1), t.d) : Promise.resolve(0),
    needPrev ? getEntries(shiftYm(ym, -1)) : Promise.resolve([]),
    // 결제 예정은 이번 달을 볼 때만 뜻이 있다. 달을 넘어 7일 안(11/28이면 12/1까지)
    isThisMonth ? getUpcoming(t.ymd, 7) : Promise.resolve([]),
  ]);

  const { budget } = totalsOf(groups);
  const spent = spentOf(entries);
  const dim = daysInMonth(ym);
  // 곡선은 이번 달이면 오늘까지, 지난 달이면 말일까지, 다음 달이면 그리지 않는다
  const lastDay = isThisMonth ? t.d : ym < t.ym ? dim : 0;

  // 최근 기록은 오늘·어제뿐이다. 두 사람이 같이 쓰므로 상대의 오늘 기록이 여기 남는다.
  // 다른 달을 보고 있으면 그 달의 마지막 두 날
  const days = isThisMonth
    ? [t.ymd, yesterdayOf(t.ymd)]
    : [...new Set(entries.map((e) => e.occurred_on))].slice(0, 2);
  const recent = [...entries, ...prevEntries].filter((e) => days.includes(e.occurred_on));

  return (
    <SummaryScreen
      ym={ym}
      todayYmd={t.ymd}
      budget={budget}
      spent={spent}
      lastMonthSame={lastMonthSame}
      recent={recent}
      upcoming={upcoming}
      chart={
        <SpendChart byDay={byDayOf(entries)} budget={budget} daysInMonth={dim} lastDay={lastDay} />
      }
    />
  );
}
