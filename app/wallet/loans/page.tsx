import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { getLoans, loansTotalOf } from '@/lib/loans';
import { MONTH_COOKIE, pickYm } from '@/lib/month';
import { LoansScreen } from '@/components/LoansScreen';

export const dynamic = 'force-dynamic';

/** 상환표 창 - 이번 달 앞 2회 + 이번 달 + 뒤 9회 = 12줄. 나머지는 '전체 보기'로 가져온다 */
const WINDOW = { before: 2, after: 9 };

export default async function LoansPage({
  searchParams,
}: {
  searchParams: Promise<{ m?: string; loan?: string }>;
}) {
  // 허용 목록에 있는지 요청마다 확인한다. 목록에서 빠지면 다음 요청부터 막힌다
  if (!(await currentUser())) redirect('/login');

  const { m, loan } = await searchParams;
  const ym = pickYm(m, (await cookies()).get(MONTH_COOKIE)?.value);
  // 계획의 `상환표` 꼬리표에서 들어오면 그 대출의 회차를 펼친다
  const focusLoanId = /^\d+$/.test(loan ?? '') ? Number(loan) : null;
  const loans = await getLoans(ym, WINDOW);

  return (
    <LoansScreen ym={ym} loans={loans} total={loansTotalOf(loans)} focusLoanId={focusLoanId} />
  );
}
