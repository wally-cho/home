'use client';

import { useEffect, useRef, useState } from 'react';
import { completeTodo, reopenTodo } from '@/lib/actions';
import { unwrap } from '@/lib/result';
import type { TodoGroups, TodoRow as Todo } from '@/lib/todo';
import { Card } from '../ui/Card';
import { Chip } from '../ui/Chip';
import { EmptyState } from '../ui/EmptyState';
import { FilterChips } from '../ui/FilterChips';
import { useToast } from '../ui/Toast';
import { useFreshIds } from '../ui/useFreshIds';
import { personColor, sharedColor, shortDate, whoToParam, type Member } from './format';
import { TodoItemRow } from './TodoRow';
import { useReportAssignee, useTodo } from './TodoHost';

/** 체크한 줄이 그 자리에 머무는 시간. 무엇을 끝냈는지 눈으로 확인한다 */
export const CHECK_DWELL_MS = 600;
/** 줄이 접히는 시간 */
export const COLLAPSE_MS = 200;

/**
 * 필터 - `me`(나에게 맡긴 것만, 같이는 빼고), 구성원 번호, `both`(담당 없음만). null = 전체.
 * 주소에는 별칭(`me` · `partner` · `together`)으로 둔다(format.ts의 whoToParam)
 */
export type Who = string | null;

const GROUPS: { key: keyof TodoGroups; title: string }[] = [
  { key: 'overdue', title: '밀린 일' },
  { key: 'today', title: '오늘' },
  { key: 'week', title: '이번 주' },
  { key: 'later', title: '나중' },
  { key: 'someday', title: '언젠가' },
];

export function matchesWho(t: Todo, who: Who, me: string | null): boolean {
  if (!who) return true;
  if (who === 'both') return t.assignee === null;
  if (who === 'me') return !!me && t.assignee === me;
  return t.assignee === who;
}

/**
 * 할 일 요약 `/todo`. 한 화면에 결론 하나 - 지금 해야 할 것.
 * 묶음: 밀린 일 → 오늘 → 이번 주 → 나중 → 언젠가. 빈 묶음은 머리째 없다.
 *
 * 체크는 낙관적이다. 누르는 순간 원이 차고 취소선, 600ms 머문 뒤 접혀 사라진다. 서버에는 누른
 * 순간 보낸다. 실패하면 줄이 돌아오고 토스트로 이유를 말한다.
 */
export function TodoSummaryScreen({
  groups,
  members,
  me,
  today,
  who: initialWho,
}: {
  groups: TodoGroups;
  members: Member[];
  me: string | null;
  today: string;
  who: Who;
}) {
  const toast = useToast();
  const { openNew, openEdit } = useTodo();
  const [who, setWho] = useState<Who>(initialWho);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [leaving, setLeaving] = useState<Set<number>>(new Set());
  const [gone, setGone] = useState<Set<number>>(new Set());
  // 체크한 줄의 사본. 서버가 600ms보다 빨리 답해 새 목록에서 줄이 빠져도 접히는 것이 끝날 때까지
  // 이 사본으로 그 자리에 그린다. 접히고 나면 지우고 서버 목록이 맡는다
  const [held, setHeld] = useState<
    Map<number, { todo: Todo; group: keyof TodoGroups; at: number }>
  >(new Map());
  // 줄마다 따로 둔다. 실패·되돌리기로 줄이 돌아오면 그 줄의 것만 끊는다 - 안 끊으면 돌아온 줄을
  // 남은 타이머가 다시 숨긴다
  const timers = useRef<Map<number, number[]>>(new Map());

  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((ts) => ts.forEach((t) => window.clearTimeout(t)));
  }, []);

  // 보고 있던 목록에 바로 나타나도록 [+]의 담당 기본값이 필터를 따른다
  useReportAssignee(who === null ? undefined : who === 'both' ? null : who === 'me' ? me : who);

  const all = GROUPS.flatMap((g) => groups[g.key]);
  const fresh = useFreshIds(
    all.map((t) => ({
      id: t.id,
      sig: `${t.title}:${t.assignee}:${t.due_on}:${t.repeat_rule}:${t.memo}`,
    })),
    who ?? 'all',
  );

  // 새 줄(방금 넣은 것, 체크로 생긴 다음 회차)이 화면 밖 묶음에 들어가면 반짝임이 안 보인다.
  // 보이게 당겨 온다 - 이미 보이면 움직이지 않는다(nearest)
  const screenRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!fresh.size) return;
    const row = screenRef.current?.querySelector<HTMLElement>('.todo-item.is-flash');
    row?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [fresh]);

  const pickWho = (next: Who) => {
    setWho(next);
    // 뒤로 가기·새로고침에도 남게 주소에 둔다. 서버를 다시 부르지 않는다
    const param = whoToParam(next, me, members);
    const url = param ? `/todo?who=${param}` : '/todo';
    window.history.replaceState(window.history.state, '', url);
  };

  const drop = <T,>(set: Set<T>, id: T) => {
    const n = new Set(set);
    n.delete(id);
    return n;
  };
  const release = (id: number) =>
    setHeld((m) => {
      if (!m.has(id)) return m;
      const n = new Map(m);
      n.delete(id);
      return n;
    });
  /** 줄을 돌려놓는다. 사본은 `keep`이면 남긴다 - 되돌리기가 서버에 닿기 전에도 줄이 보이게 */
  const bringBack = (id: number, keep = false) => {
    timers.current.get(id)?.forEach((t) => window.clearTimeout(t));
    timers.current.delete(id);
    setChecked((s) => drop(s, id));
    setLeaving((s) => drop(s, id));
    setGone((s) => drop(s, id));
    if (!keep) release(id);
  };

  const check = async (t: Todo, group: keyof TodoGroups) => {
    if (checked.has(t.id)) return;
    setChecked((s) => new Set(s).add(t.id));
    // 자리는 거르기 전 묶음에서 센다. 사본을 끼울 때도 거르기 전 목록에 끼운다
    const at = groups[group].findIndex((x) => x.id === t.id);
    setHeld((m) =>
      new Map(m).set(t.id, { todo: t, group, at: at < 0 ? (m.get(t.id)?.at ?? 0) : at }),
    );
    timers.current.set(t.id, [
      window.setTimeout(() => setLeaving((s) => new Set(s).add(t.id)), CHECK_DWELL_MS),
      window.setTimeout(() => {
        timers.current.delete(t.id);
        setGone((s) => new Set(s).add(t.id));
        release(t.id);
      }, CHECK_DWELL_MS + COLLAPSE_MS),
    ]);
    try {
      const res: unknown = unwrap(await completeTodo(t.id));
      const r = res && typeof res === 'object' ? (res as Record<string, unknown>) : {};
      // 상대가 먼저 끝냈다. 되돌리기를 띄우면 그것이 상대가 끝낸 것을 다시 연다
      if (r.alreadyDone === true) {
        toast('이미 끝난 일');
        return;
      }
      const next = typeof r.nextDue === 'string' ? r.nextDue : null;
      toast(`${t.title} 끝${next ? ` · 다음 ${shortDate(next)}` : ''}`, async () => {
        bringBack(t.id, true);
        try {
          const back: unknown = unwrap(await reopenTodo(t.id));
          if (back && typeof back === 'object' && 'repeatMoved' in back && back.repeatMoved) {
            toast('다시 열었습니다 · 반복은 다음 회차에 있습니다');
          }
        } catch (e) {
          toast((e as Error).message || '되돌리지 못했습니다');
        } finally {
          release(t.id);
        }
      });
    } catch (e) {
      bringBack(t.id);
      toast((e as Error).message || '끝내지 못했습니다');
    }
  };

  const ids = new Set(all.map((t) => t.id));
  const listOf = (key: keyof TodoGroups) => {
    const list = [...groups[key]];
    // 서버 목록에서 이미 빠진 사본을 원래 자리에 끼운다
    [...held.values()]
      .filter((h) => h.group === key && !ids.has(h.todo.id))
      .sort((a, b) => a.at - b.at)
      .forEach((h) => list.splice(Math.min(h.at, list.length), 0, h.todo));
    return list.filter((t) => matchesWho(t, who, me) && !gone.has(t.id));
  };
  const visible = GROUPS.map((g) => ({ ...g, list: listOf(g.key) })).filter((g) => g.list.length);

  const meMember = members.find((m) => m.kakao_id === me);
  const others = members.filter((m) => m.kakao_id !== me);
  const chips = [
    ...(me ? [{ id: 'me', label: '나', color: personColor(meMember?.hue) }] : []),
    ...others.map((m) => ({ id: m.kakao_id, label: m.name, color: personColor(m.hue) })),
    { id: 'both', label: '같이', color: sharedColor(members) },
  ];
  const emptyText =
    who === null
      ? '할 일이 없습니다'
      : who === 'both'
        ? '같이 할 일이 없습니다'
        : who === 'me'
          ? '나에게 맡긴 일이 없습니다'
          : `${others.find((m) => m.kakao_id === who)?.name ?? '그 사람'}에게 맡긴 일이 없습니다`;

  return (
    <main ref={screenRef} className="ui-screen todo">
      {/* 구성원이 한 명뿐이면 고를 사람이 없다 */}
      {members.length >= 2 && (
        <FilterChips items={chips} value={who} onChange={pickWho} label="담당" allLabel="전체" />
      )}

      {visible.length === 0 && (
        <Card>
          <EmptyState text={emptyText} action={{ label: '할 일 추가', onClick: openNew }} />
        </Card>
      )}

      {visible.map((g) => (
        <section key={g.key} className="ui-section">
          <div className="ui-section-head">
            <h2>
              {g.title}{' '}
              {g.key === 'overdue' ? (
                <Chip tone="neg">{g.list.length}</Chip>
              ) : (
                <span className="num">{g.list.length}</span>
              )}
            </h2>
          </div>
          <Card flush>
            {g.list.map((t) => (
              <TodoItemRow
                key={t.id}
                todo={t}
                members={members}
                me={me}
                today={today}
                showPerson={who === null}
                showDue={g.key !== 'today'}
                checked={checked.has(t.id)}
                leaving={leaving.has(t.id)}
                flash={fresh.has(t.id)}
                onCheck={() => void check(t, g.key)}
                onOpen={() => openEdit(t)}
              />
            ))}
          </Card>
        </section>
      ))}
    </main>
  );
}
