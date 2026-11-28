import type { TodoRow as Todo } from '@/lib/todo';
import { CHECK } from '../ui/icons';
import {
  dueLabel,
  personColor,
  personLabel,
  repeatLabel,
  sharedColor,
  type Member,
} from './format';

/** 사람 점. 담당이 `같이`면 두 사람 색 반반 */
export function PersonDot({ id, members }: { id: string | null; members: Member[] }) {
  if (id) {
    const m = members.find((x) => x.kakao_id === id);
    return (
      <i className="todo-dot" style={{ background: personColor(m?.hue) }} aria-hidden="true" />
    );
  }
  return <i className="todo-dot" style={{ background: sharedColor(members) }} aria-hidden="true" />;
}

const MEMO = <path d="M5 4h14v16H5zM8 9h8M8 13h5" />;

/**
 * 할 일 한 줄. **원만 체크다** - 줄의 나머지는 편집 시트를 연다. 동작이 하나씩이다.
 * 둘째 줄은 `사람 · 기한 · 반복`, 비면 없다. 메모가 있으면 작은 아이콘만(내용은 시트에서).
 */
export function TodoItemRow({
  todo,
  members,
  me,
  today,
  showPerson = true,
  showDue = true,
  done = false,
  sub,
  checked,
  leaving,
  flash,
  onCheck,
  onOpen,
}: {
  todo: Todo;
  members: Member[];
  me: string | null;
  today: string;
  /** 필터로 한 사람만 보고 있으면 사람 표시를 뺀다 - 다 같은 사람이다 */
  showPerson?: boolean;
  /** 오늘 묶음은 기한을 쓰지 않는다 - 머리가 말한다 */
  showDue?: boolean;
  /** 끝낸 일 - 채운 원(누르면 다시 열기), 취소선 없음 */
  done?: boolean;
  /** 둘째 줄을 통째로 정한다(끝낸 일의 `나래가 끝냄 · 09:12`) */
  sub?: React.ReactNode;
  checked?: boolean;
  leaving?: boolean;
  flash?: boolean;
  onCheck: () => void;
  onOpen: () => void;
}) {
  const due = showDue ? dueLabel(todo.due_on, today) : null;
  const repeat = repeatLabel(todo.repeat_rule);
  const bits: React.ReactNode[] = [];
  if (sub) bits.push(sub);
  else {
    if (showPerson)
      bits.push(
        <span key="p" className="todo-person">
          <PersonDot id={todo.assignee} members={members} />
          {personLabel(todo.assignee, me, members)}
        </span>,
      );
    if (due)
      bits.push(
        <span key="d" className={due.overdue ? 'neg' : undefined}>
          {due.text}
        </span>,
      );
    if (repeat) bits.push(<span key="r">↻ {repeat}</span>);
  }
  const filled = done || checked;
  const cls =
    'todo-item' +
    (done ? ' is-done' : '') +
    (checked ? ' is-checked' : '') +
    (leaving ? ' is-leaving' : '') +
    (flash ? ' is-flash' : '');

  return (
    <div className={cls}>
      <button
        type="button"
        className="todo-check"
        role="checkbox"
        aria-checked={!!filled}
        aria-label={done ? `${todo.title} 다시 열기` : `${todo.title} 끝내기`}
        onClick={onCheck}
      >
        <i aria-hidden="true">{filled && <svg viewBox="0 0 24 24">{CHECK}</svg>}</i>
      </button>
      <button type="button" className="todo-main" onClick={onOpen}>
        <span className="todo-item-title">{todo.title}</span>
        {(bits.length > 0 || todo.memo) && (
          <span className="todo-item-sub">
            {bits.map((b, i) => (
              <span key={i} className="todo-bit">
                {b}
              </span>
            ))}
            {todo.memo && (
              <svg className="todo-memo-mark" viewBox="0 0 24 24" aria-label="메모 있음" role="img">
                {MEMO}
              </svg>
            )}
          </span>
        )}
      </button>
    </div>
  );
}
