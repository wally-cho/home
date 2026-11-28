import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { getOpenTodos, groupTodos } from '@/lib/todo';
import { getMembersCached } from '@/lib/members';
import { today } from '@/lib/month';
import { TodoSummaryScreen } from '@/components/todo/TodoSummaryScreen';
import { whoFromParam } from '@/components/todo/format';

export const dynamic = 'force-dynamic';

/** 할 일 요약 `/todo`. 필터는 `?who=me|partner|together` - 주소에 카카오 회원번호를 쓰지 않는다 */
export default async function TodoPage({
  searchParams,
}: {
  searchParams: Promise<{ who?: string }>;
}) {
  // 허용 목록에 있는지 요청마다 확인한다
  const me = await currentUser();
  if (!me) redirect('/login');

  const t = today();
  const [open, members, { who }] = await Promise.all([
    getOpenTodos(),
    getMembersCached(),
    searchParams,
  ]);
  const list = members.map((m) => ({ kakao_id: m.kakao_id, name: m.name, hue: m.hue }));

  return (
    <TodoSummaryScreen
      groups={groupTodos(open, t.ymd)}
      members={list}
      me={me}
      today={t.ymd}
      // 모르는 값은 전체로 - 주소를 손으로 고쳐도 빈 목록이 되지 않게
      who={whoFromParam(who, me, list)}
    />
  );
}
