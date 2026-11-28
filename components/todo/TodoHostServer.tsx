import { currentUser } from '@/auth';
import { getMembersCached } from '@/lib/members';
import { getOpenTodos } from '@/lib/todo';
import { TodoProvider, type TodoContextData } from './TodoHost';

/** 할 일 시트의 재료. 실패하면 null - 시트만 못 열고 화면은 멀쩡하다 */
export async function loadTodoData(): Promise<TodoContextData | null> {
  try {
    const [members, me, open] = await Promise.all([
      getMembersCached(),
      currentUser(),
      getOpenTodos(),
    ]);
    return {
      members: members.map((m) => ({ kakao_id: m.kakao_id, name: m.name, hue: m.hue })),
      me,
      open: open.map((t) => ({ title: t.title, due_on: t.due_on, repeat_rule: t.repeat_rule })),
    };
  } catch (err) {
    console.warn('[todo] 할 일 시트 재료를 읽지 못했습니다', err);
    return null;
  }
}

/** 할 일 시트의 호스트(서버). 할 일 레이아웃과 허브가 같이 쓴다. 재료를 기다리지 않는다 */
export function TodoHost({ children }: { ym?: string; children: React.ReactNode }) {
  return <TodoProvider data={loadTodoData()}>{children}</TodoProvider>;
}
