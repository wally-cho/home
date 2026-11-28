import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { getPlan, getUpcoming, totalsOf } from '@/lib/plan';
import { getEntries, spentOf, byDayOf, spentUntil } from '@/lib/entries';
import { daysInMonth, MONTH_COOKIE, pickYm, shiftYm, today } from '@/lib/month';
import { SummaryScreen } from '@/components/wallet/SummaryScreen';

import { SpendChart } from '@/components/SpendChart';

/** 요약의 최근 기록 줄 수. 한 달치 목록은 기록 탭의 몫이다 */
const RECENT_ROWS = 5;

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

  const [groups, entries, lastMonthSame, upcoming] = await Promise.all([
    getPlan(ym),
    getEntries(ym),
    // 지난달 1일부터 같은 날짜까지. 지난달이 더 짧으면 말일까지(spentUntil이 자른다)
    isThisMonth ? spentUntil(shiftYm(ym, -1), t.d) : Promise.resolve(0),
    // 결제 예정은 이번 달을 볼 때만 뜻이 있다. 달을 넘어 7일 안(11/28이면 12/1까지)
    isThisMonth ? getUpcoming(t.ymd, 7) : Promise.resolve([]),
  ]);

  const { budget } = totalsOf(groups);
  const spent = spentOf(entries);
  const dim = daysInMonth(ym);
  // 곡선은 이번 달이면 오늘까지, 지난 달이면 말일까지, 다음 달이면 그리지 않는다
  const lastDay = isThisMonth ? t.d : ym < t.ym ? dim : 0;

  // 최근 기록은 날짜와 상관없이 마지막 다섯 줄이다. 오늘·어제로 자르면 이틀 기록이 없는 날 칸이
  // 통째로 비었다. 이번 달이 다섯 줄이 안 되면(월초) 지난달 끝에서 채운다
  const pool =
    isThisMonth && entries.length < RECENT_ROWS
      ? [...entries, ...(await getEntries(shiftYm(ym, -1)))]
      : entries;
  const recent = pool.slice(0, RECENT_ROWS);
  // 날짜 머리의 합계는 그날 전체로 센다 - 다섯 줄에 잘린 날도 하루치 합이 맞아야 한다
  const dayTotals: Record<string, { sum: number; n: number }> = {};
  for (const e of pool) {
    if (!recent.some((r) => r.occurred_on === e.occurred_on)) continue;
    const d = (dayTotals[e.occurred_on] ??= { sum: 0, n: 0 });
    d.sum += Number(e.amount);
    d.n += 1;
  }

  return (
    <SummaryScreen
      ym={ym}
      todayYmd={t.ymd}
      budget={budget}
      spent={spent}
      lastMonthSame={lastMonthSame}
      recent={recent}
      dayTotals={dayTotals}
      upcoming={upcoming}
      chart={
        <SpendChart byDay={byDayOf(entries)} budget={budget} daysInMonth={dim} lastDay={lastDay} />
      }
    />
  );
}
