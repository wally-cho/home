import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { getPlan, plansByDayOf, totalsOf } from '@/lib/plan';
import { categoryStatsFrom, getEntries, searchEntries, spentOf } from '@/lib/entries';
import { MONTH_COOKIE, pickYm, today } from '@/lib/month';
import { LogScreen, type CategoryChip } from '@/components/wallet/LogScreen';

export const dynamic = 'force-dynamic';

/** 검색어 길이. searchEntries도 같은 길이에서 자른다 */
const Q_MAX = 40;

export default async function LogPage({
  searchParams,
}: {
  searchParams: Promise<{ m?: string; q?: string | string[] }>;
}) {
  // 허용 목록에 있는지 요청마다 확인한다. 목록에서 빠지면 다음 요청부터 막힌다
  if (!(await currentUser())) redirect('/login');

  const t = today();
  const { m, q: rawQ } = await searchParams;
  // 월은 화면 전체가 공유한다. URL이 우선이고, 없으면 쿠키다
  const ym = pickYm(m, (await cookies()).get(MONTH_COOKIE)?.value);
  // 검색은 모든 달에서 찾는다. 검색 결과가 뒤로 가기로 돌아와야 하므로 `?q=`는 URL에 남는다
  const q = (typeof rawQ === 'string' ? rawQ : '').trim().slice(0, Q_MAX);

  const [groups, entries, results] = await Promise.all([
    getPlan(ym),
    getEntries(ym),
    q ? searchEntries(q) : Promise.resolve(null),
  ]);

  const { budget } = totalsOf(groups);

  // 카테고리 칩 = 그 달 합계 겸 필터. 숨긴 카테고리의 지난 기록도 제 이름으로 센다 -
  // 이름과 색은 기록 행에 함께 실려 온다
  const meta = new Map(entries.map((e) => [e.category_id, e]));
  const chips: CategoryChip[] = [...categoryStatsFrom(entries)]
    .map(([id, s]) => ({
      id,
      name: meta.get(id)?.category_name ?? '',
      hue: meta.get(id)?.category_hue ?? null,
      total: s.total,
      count: s.count,
    }))
    .sort((a, b) => b.total - a.total || a.id - b.id);

  return (
    <LogScreen
      ym={ym}
      todayYmd={t.ymd}
      budget={budget}
      spent={spentOf(entries)}
      entries={entries}
      chips={chips}
      plansByDay={plansByDayOf(groups, ym)}
      q={q}
      results={results}
    />
  );
}
