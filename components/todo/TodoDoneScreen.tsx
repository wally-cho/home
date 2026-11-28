'use client';

import Link from 'next/link';
import { useState } from 'react';
import { recompleteTodo, reopenTodo } from '@/lib/actions';
import { unwrap } from '@/lib/result';
import type { TodoRow as Todo } from '@/lib/todo';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { useToast } from '../ui/Toast';
import { doneByLabel, doneDayLabel, kstOfUtc, monthDay, repeatLabel, type Member } from './format';
import { TodoItemRow } from './TodoRow';
import { useTodo } from './TodoHost';

/**
 * 끝낸 일 `/todo/done`. 끝낸 날짜로 묶고 최신이 위. 채운 원을 누르면 다시 연다(요약의 원래
 * 묶음으로). 맨 위 한 줄은 이번 주에 끝낸 개수와 사람별 개수 - 칭찬도 경쟁도 아닌 사실 한 줄.
 */
export function TodoDoneScreen({
  done,
  stats,
  members,
  me,
  today,
  more,
}: {
  done: Todo[];
  /** 이번 주(월~일) 끝낸 개수와 사람별 - 목록이 잘려도 맞게 서버가 센다 */
  stats: { total: number; byMember: Record<string, number> };
  members: Member[];
  me: string | null;
  today: string;
  /** 더 읽을 것이 있으면 다음 쪽 주소 */
  more: string | null;
}) {
  const toast = useToast();
  const { openEdit } = useTodo();
  const [gone, setGone] = useState<Set<number>>(new Set());

  const rows = done
    .filter((t) => t.done_at && !gone.has(t.id))
    .map((t) => ({ t, at: kstOfUtc(t.done_at as string) }));

  // 이번 주 사람별, 나를 앞에
  const byPerson = members
    .map((m) => ({ m, n: stats.byMember[m.kakao_id] ?? 0 }))
    .filter((x) => x.n > 0)
    .sort((a, b) => (a.m.kakao_id === me ? -1 : b.m.kakao_id === me ? 1 : 0));

  const days = [...new Set(rows.map((r) => r.at.ymd))];

  const reopen = async (t: Todo) => {
    setGone((s) => new Set(s).add(t.id));
    try {
      const res = unwrap(await reopenTodo(t.id));
      const { prevDoneAt: doneAt, prevDoneBy: doneBy } = res;
      // 되돌리기는 새로 끝내는 것이 아니라 원래 끝낸 시각·사람을 되살린다
      toast(
        res.repeatMoved ? '다시 열었습니다 · 반복은 다음 회차에 있습니다' : '다시 열었습니다',
        doneAt && doneBy
          ? async () => {
              try {
                unwrap(await recompleteTodo(t.id, { doneAt, doneBy }));
                setGone((s) => {
                  const n = new Set(s);
                  n.delete(t.id);
                  return n;
                });
              } catch (e) {
                toast((e as Error).message || '되돌리지 못했습니다');
              }
            }
          : undefined,
      );
    } catch (e) {
      setGone((s) => {
        const n = new Set(s);
        n.delete(t.id);
        return n;
      });
      toast((e as Error).message || '다시 열지 못했습니다');
    }
  };

  return (
    <main className="ui-screen todo">
      {stats.total > 0 && (
        <p className="todo-week">
          이번 주 <b className="num">{stats.total}</b>개 끝냄
          {byPerson.map(({ m, n }) => (
            <span key={m.kakao_id}>
              {' · '}
              {m.kakao_id === me ? '나' : m.name} <b className="num">{n}</b>
            </span>
          ))}
        </p>
      )}

      {rows.length === 0 && (
        <Card>
          <EmptyState text="아직 끝낸 일이 없습니다" />
        </Card>
      )}

      {days.map((d) => (
        <section key={d} className="ui-section">
          <div className="ui-section-head">
            <h2>{doneDayLabel(d, today)}</h2>
          </div>
          <Card flush>
            {rows
              .filter((r) => r.at.ymd === d)
              .map(({ t, at }) => {
                const repeat = repeatLabel(t.repeat_rule);
                return (
                  <TodoItemRow
                    key={t.id}
                    todo={t}
                    members={members}
                    me={me}
                    today={today}
                    done
                    sub={
                      <>
                        {/* 원래 기한 - 같은 제목의 반복이 어느 회차였는지 가른다 */}
                        {t.due_on && (
                          <>
                            <span className="num">{monthDay(t.due_on)}</span> 몫 ·{' '}
                          </>
                        )}
                        {doneByLabel(t.done_by, me, members)} · <span className="num">{at.hm}</span>
                        {repeat && <> · ↻ {repeat}</>}
                      </>
                    }
                    onCheck={() => void reopen(t)}
                    onOpen={() => openEdit(t)}
                  />
                );
              })}
          </Card>
        </section>
      ))}

      {more && (
        <Link href={more} replace scroll={false} className="ui-btn is-secondary is-block">
          더 보기
        </Link>
      )}
    </main>
  );
}
