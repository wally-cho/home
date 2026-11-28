import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { doneStats, getDoneTodos } from '@/lib/todo';
import { getMembersCached } from '@/lib/members';
import { today } from '@/lib/month';
import { TodoDoneScreen } from '@/components/todo/TodoDoneScreen';

export const dynamic = 'force-dynamic';

/** 끝낸 일 `/todo/done`. 최근 60일은 전부, 그보다 오래된 것은 `?more=N`이 50개씩 더 읽는다 */
export default async function TodoDonePage({
  searchParams,
}: {
  searchParams: Promise<{ more?: string }>;
}) {
  // 허용 목록에 있는지 요청마다 확인한다
  const me = await currentUser();
  if (!me) redirect('/login');

  const { more } = await searchParams;
  const n = Math.max(0, Math.trunc(Number(more) || 0));
  const t = today();
  const [{ rows, hasMore }, stats, members] = await Promise.all([
    getDoneTodos(t.ymd, n),
    doneStats(t.ymd),
    getMembersCached(),
  ]);

  return (
    <TodoDoneScreen
      done={rows}
      stats={stats}
      members={members.map((m) => ({ kakao_id: m.kakao_id, name: m.name, hue: m.hue }))}
      me={me}
      today={t.ymd}
      more={hasMore ? `/todo/done?more=${n + 1}` : null}
    />
  );
}
