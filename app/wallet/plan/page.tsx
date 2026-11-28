import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { getPlan, totalsOf } from '@/lib/plan';
import { spentUntil } from '@/lib/entries';
import { getMethods } from '@/lib/categories';
import { getLoanOptions } from '@/lib/loans';
import { daysInMonth, MONTH_COOKIE, pickYm } from '@/lib/month';
import { PlanScreen } from '@/components/PlanScreen';

export const dynamic = 'force-dynamic';

export default async function PlanPage({
  searchParams,
}: {
  searchParams: Promise<{ m?: string; item?: string }>;
}) {
  // 허용 목록에 있는지 요청마다 확인한다. 목록에서 빠지면 다음 요청부터 막힌다
  if (!(await currentUser())) redirect('/login');

  const { m, item } = await searchParams;
  // 월은 화면 전체가 공유한다. URL이 우선이고, 없으면 쿠키다
  const ym = pickYm(m, (await cookies()).get(MONTH_COOKIE)?.value);
  // 요약의 `결제 예정` 줄에서 들어오면 그 항목의 시트를 바로 연다
  const focusItemId = /^\d+$/.test(item ?? '') ? Number(item) : null;

  const [groups, spent, methods, loans] = await Promise.all([
    getPlan(ym),
    // 유동 그룹 진행 막대에 쓴 돈 합계만 필요하다. 기록 목록을 읽지 않는다
    spentUntil(ym, daysInMonth(ym)),
    getMethods(),
    getLoanOptions(),
  ]);

  return (
    <PlanScreen
      ym={ym}
      groups={groups}
      totals={totalsOf(groups)}
      spent={spent}
      methods={methods.map((x) => ({ id: x.id, name: x.name }))}
      loans={loans.map((l) => ({ id: l.id, name: l.name }))}
      focusItemId={focusItemId}
    />
  );
}
