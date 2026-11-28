import 'server-only';
import { cache } from 'react';
import { db, BOOK_ID, type Db } from './db';
import { daysInMonth } from './month';
import type { RepeatRule, TodoInput } from './validate';

/**
 * 할 일 영역. 둘이 같이 보는 목록이다 - 누가 할지(assignee, null = 같이)와 언제까지(due_on)만
 * 붙이고 끝내면 체크한다.
 *
 * **반복은 배치 없이 돈다.** 반복 할 일을 끝내는 순간 같은 트랜잭션에서 다음 회차를 만든다.
 * 되돌리면 그 회차를 아직 아무도 안 건드렸을 때만 지운다. 크론이 없어도 되고 "배치를 만들지
 * 않는다" 결정과 맞는다.
 *
 * 쓰기 함수는 첫 인자가 `tx`다(lib/writes.ts와 같은 규칙). 일정 쓰기가 lib/calendar.ts에 있는
 * 것처럼 할 일의 쓰기도 이 파일에 둔다.
 */

export interface TodoRow {
  id: number;
  title: string;
  memo: string | null;
  /** 카카오 회원번호. null = 같이 */
  assignee: string | null;
  /** 'YYYY-MM-DD'. null = 기한 없음 */
  due_on: string | null;
  repeat_rule: RepeatRule | null;
  /** UTC 'YYYY-MM-DD HH:MM:SS'. 열린 할 일은 null */
  done_at: string | null;
  done_by: string | null;
  created_by: string | null;
  /** 끝낼 때 만든 다음 회차의 id. 반복이 아니었거나 아직 안 끝냈으면 null */
  next_id: number | null;
}

// DATETIME을 그대로 읽으면 Date가 와서 화면으로 넘길 때 시간대가 꼬인다. UTC 문자열로 내보낸다
const COLUMNS = `id, title, memo, assignee, due_on, repeat_rule,
  DATE_FORMAT(done_at, '%Y-%m-%d %H:%i:%s') AS done_at, done_by, created_by, next_id`;

/* ── 반복 ─────────────────────────────────────────────────── */

const ymdOf = (d: Date) => d.toISOString().slice(0, 10);
const utc = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

function addDays(ymd: string, n: number): string {
  const t = utc(ymd);
  t.setUTCDate(t.getUTCDate() + n);
  return ymdOf(t);
}

/** 규칙에 맞는, `after`보다 **뒤의** 첫 날 */
function nextAfter(rule: RepeatRule, after: string): string {
  if (rule === 'daily') return addDays(after, 1);
  const [kind, raw] = rule.split(':');
  const n = Number(raw);
  if (kind === 'weekly') {
    const dow = utc(after).getUTCDay();
    return addDays(after, (n - dow + 7) % 7 || 7);
  }
  // monthly: 그 달의 n일(32 = 말일, 31일이 없는 달은 말일). 이번 달에 아직 안 왔으면 이번 달
  const ym = after.slice(0, 7);
  const dayIn = (m: string) => `${m}-${String(Math.min(n, daysInMonth(m))).padStart(2, '0')}`;
  const here = dayIn(ym);
  if (here > after) return here;
  const [y, m] = ym.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return dayIn(next);
}

/**
 * 반복 할 일의 다음 기한 = **`max(기한, 오늘)`보다 뒤인 첫 회차**.
 *
 * 일찍 끝내면(금요일 할 일을 수요일에) 다음 금요일, 밀려서 끝내면(지난주 목요일 것을 오늘)
 * 오늘 뒤의 첫 목요일이다 - 밀린 회차가 줄줄이 쌓이지 않는다. 기한이 없으면 오늘 뒤의 첫 회차다
 * (입력에서 기한 없는 반복은 오늘로 채우므로 드물다). 31일 규칙은 2월에 말일(28·29일)로 가고
 * 3월에는 다시 31일이다 - 규칙이 날짜를 쥐고 있으므로 밀리지 않는다.
 */
export function nextDue(rule: RepeatRule, dueOn: string | null, todayYmd: string): string {
  return nextAfter(rule, dueOn && dueOn > todayYmd ? dueOn : todayYmd);
}

/* ── 읽기 ─────────────────────────────────────────────────── */

/** 열린 할 일 전부. 기한 있는 것 먼저, 기한 순(같으면 만든 순). 요약 화면이 읽는다 */
export const getOpenTodos = cache(async function getOpenTodos(d: Db = db): Promise<TodoRow[]> {
  return d.query<TodoRow>(
    `SELECT ${COLUMNS} FROM todo
      WHERE book_id = ? AND deleted_at IS NULL AND done_at IS NULL
      ORDER BY due_on IS NULL, due_on, id`,
    [BOOK_ID],
  );
});

export const DONE_RECENT_DAYS = 60;
export const DONE_PAGE = 50;

/** KST 날짜의 자정을 UTC DATETIME 문자열로. done_at은 UTC로 저장돼 있다 */
function kstMidnightUtc(ymd: string): string {
  return new Date(`${ymd}T00:00:00+09:00`).toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * 끝낸 일. 최근 60일(오늘 포함)은 전부, 그보다 오래된 것은 '더 보기'를 누른 횟수(`more`)만큼
 * 50개씩 붙인다. 최신이 위다. `hasMore`면 '더 보기'를 그린다.
 * 묶음(오늘·어제·11월 24일)은 화면이 done_at으로 한다.
 */
export async function getDoneTodos(
  todayYmd: string,
  more = 0,
  d: Db = db,
): Promise<{ rows: TodoRow[]; hasMore: boolean }> {
  const since = kstMidnightUtc(addDays(todayYmd, -DONE_RECENT_DAYS + 1));
  const older = Math.max(0, Math.min(40, Math.trunc(more))) * DONE_PAGE;
  const [recent, past] = await Promise.all([
    d.query<TodoRow>(
      `SELECT ${COLUMNS} FROM todo
        WHERE book_id = ? AND deleted_at IS NULL AND done_at >= ?
        ORDER BY done_at DESC, id DESC`,
      [BOOK_ID, since],
    ),
    d.query<TodoRow>(
      `SELECT ${COLUMNS} FROM todo
        WHERE book_id = ? AND deleted_at IS NULL AND done_at < ?
        ORDER BY done_at DESC, id DESC
        LIMIT ${older + 1}`,
      [BOOK_ID, since],
    ),
  ]);
  return { rows: [...recent, ...past.slice(0, older)], hasMore: past.length > older };
}

/**
 * 이번 주(월~일, KST) 끝낸 개수와 사람별 개수. 끝낸 일 맨 위의 한 줄
 * `이번 주 9개 끝냄 · 나 5 · 나래 4`가 쓴다.
 */
export async function doneStats(
  todayYmd: string,
  d: Db = db,
): Promise<{ total: number; byMember: Record<string, number> }> {
  const dow = (new Date(`${todayYmd}T00:00:00Z`).getUTCDay() + 6) % 7; // 월 = 0
  const monday = addDays(todayYmd, -dow);
  const rows = await d.query<{ done_by: string | null; n: number }>(
    `SELECT done_by, COUNT(*) AS n FROM todo
      WHERE book_id = ? AND deleted_at IS NULL AND done_at >= ? AND done_at < ?
      GROUP BY done_by`,
    [BOOK_ID, kstMidnightUtc(monday), kstMidnightUtc(addDays(monday, 7))],
  );
  const byMember: Record<string, number> = {};
  let total = 0;
  for (const r of rows) {
    total += Number(r.n);
    if (r.done_by) byMember[r.done_by] = Number(r.n);
  }
  return { total, byMember };
}

export interface TodoGroups {
  /** 기한이 오늘보다 앞선 것 */
  overdue: TodoRow[];
  today: TodoRow[];
  /** 이번 주 = 내일 ~ 오늘 + 6. +7은 오늘과 같은 요일이라 '토요일'로 쓰면 오늘처럼 읽힌다 */
  week: TodoRow[];
  /** 기한이 그보다 뒤인 것 */
  later: TodoRow[];
  /** 기한 없음 */
  someday: TodoRow[];
}

/** 열린 할 일을 묶는다. 각 묶음 안의 순서는 받은 순서(기한 순) 그대로다 */
export function groupTodos(open: TodoRow[], todayYmd: string): TodoGroups {
  const weekEnd = addDays(todayYmd, 6);
  const g: TodoGroups = { overdue: [], today: [], week: [], later: [], someday: [] };
  for (const t of open) {
    if (t.done_at) continue;
    if (!t.due_on) g.someday.push(t);
    else if (t.due_on < todayYmd) g.overdue.push(t);
    else if (t.due_on === todayYmd) g.today.push(t);
    else if (t.due_on <= weekEnd) g.week.push(t);
    else g.later.push(t);
  }
  return g;
}

/** 허브 카드용 건수. 오늘 기한 · 밀린 것 · 열린 전체 */
export async function todoCounts(
  todayYmd: string,
  d: Db = db,
): Promise<{ today: number; overdue: number; open: number }> {
  const row = await d.queryOne<{ today: number | null; overdue: number | null; open: number }>(
    `SELECT SUM(due_on = ?) AS today, SUM(due_on < ?) AS overdue, COUNT(*) AS open
       FROM todo WHERE book_id = ? AND deleted_at IS NULL AND done_at IS NULL`,
    // 플레이스홀더 등장 순서: today · today · book_id
    [todayYmd, todayYmd, BOOK_ID],
  );
  return {
    today: Number(row?.today ?? 0),
    overdue: Number(row?.overdue ?? 0),
    open: Number(row?.open ?? 0),
  };
}

/* ── 쓰기 ─────────────────────────────────────────────────── */

async function lockTodo(
  tx: Db,
  id: number,
): Promise<{
  id: number;
  repeat_rule: RepeatRule | null;
  due_on: string | null;
  done_at: unknown;
  /** done_at을 UTC 문자열로. 되돌리기가 그대로 다시 넣는다 */
  done_at_utc: string | null;
  done_by: string | null;
  next_id: number | null;
} | null> {
  return tx.queryOne(
    `SELECT id, repeat_rule, due_on, done_at, DATE_FORMAT(done_at, '%Y-%m-%d %H:%i:%s') AS done_at_utc,
            done_by, next_id
       FROM todo
      WHERE id = ? AND book_id = ? AND deleted_at IS NULL FOR UPDATE`,
    [id, BOOK_ID],
  );
}

export async function addTodoRow(tx: Db, who: string, t: TodoInput): Promise<number> {
  const res = await tx.execute(
    `INSERT INTO todo (book_id, title, memo, assignee, due_on, repeat_rule, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [BOOK_ID, t.title, t.memo, t.assignee, t.dueOn, t.repeatRule, who],
  );
  return res.insertId;
}

/** 고친다. updated_at을 적어 '사람이 손댄 회차'가 된다 - 되돌리기가 이 회차는 지우지 않는다 */
export async function updateTodoRow(tx: Db, id: number, t: TodoInput): Promise<void> {
  await tx.execute(
    `UPDATE todo SET title = ?, memo = ?, assignee = ?, due_on = ?, repeat_rule = ?, updated_at = NOW()
      WHERE id = ? AND book_id = ? AND deleted_at IS NULL`,
    [t.title, t.memo, t.assignee, t.dueOn, t.repeatRule, id, BOOK_ID],
  );
}

/** 반복이면 다음 회차를 만들고 끝낸 줄의 next_id에 잇는다. 기한을 돌려준다 */
async function spawnNext(
  tx: Db,
  row: { id: number; repeat_rule: RepeatRule | null; due_on: string | null },
  who: string,
  todayYmd: string,
): Promise<{ nextId: number | null; nextDue: string | null }> {
  if (!row.repeat_rule) return { nextId: null, nextDue: null };
  const due = nextDue(row.repeat_rule, row.due_on, todayYmd);
  const res = await tx.execute(
    `INSERT INTO todo (book_id, title, memo, assignee, due_on, repeat_rule, created_by)
     SELECT book_id, title, memo, assignee, ?, repeat_rule, ? FROM todo WHERE id = ?`,
    [due, who, row.id],
  );
  await tx.execute(`UPDATE todo SET next_id = ? WHERE id = ?`, [res.insertId, row.id]);
  return { nextId: res.insertId, nextDue: due };
}

/**
 * 끝낸다. 반복이면 다음 회차를 같은 트랜잭션에서 만들고 끝낸 줄의 next_id가 그것을 가리킨다.
 * 다음 회차의 id와 기한을 돌려준다(토스트 문구용).
 *
 * 이미 끝난 줄이면(상대가 먼저 끝냈거나 두 번 눌렀다) 아무것도 바꾸지 않고 `alreadyDone`이다.
 * 화면은 그때 되돌리기를 띄우지 않는다 - 띄우면 '되돌리기'가 상대가 끝낸 것을 다시 연다.
 */
export async function completeTodoRow(
  tx: Db,
  id: number,
  who: string,
  todayYmd: string,
): Promise<{ nextId: number | null; nextDue: string | null; alreadyDone: boolean }> {
  const row = await lockTodo(tx, id);
  if (!row) return { nextId: null, nextDue: null, alreadyDone: false };
  if (row.done_at) return { nextId: null, nextDue: null, alreadyDone: true };
  await tx.execute(`UPDATE todo SET done_at = NOW(), done_by = ? WHERE id = ?`, [who, id]);
  return { ...(await spawnNext(tx, row, who, todayYmd)), alreadyDone: false };
}

/**
 * '다시 열기'의 되돌리기. 다시 열기 전의 끝낸 시각과 사람(reopen이 돌려준 값)을 그대로 되살린다 -
 * 새로 끝내는 것이 아니다(상대가 끝낸 것이 '내가 끝냄'·'오늘'로 바뀌면 안 된다).
 * 반복을 원래 줄이 다시 들고 있으면(다음 회차를 지우고 열었던 경우) 다음 회차를 다시 만든다.
 * 반복이 다음 회차로 옮겨 갔으면(repeatMoved) 원래 줄에는 반복이 없으므로 만들지 않는다.
 * 이미 끝난 줄이면 아무것도 안 한다.
 */
export async function recompleteTodoRow(
  tx: Db,
  id: number,
  prev: { doneAt: string; doneBy: string },
  todayYmd: string,
): Promise<{ nextId: number | null; nextDue: string | null }> {
  const row = await lockTodo(tx, id);
  if (!row || row.done_at) return { nextId: null, nextDue: null };
  await tx.execute(`UPDATE todo SET done_at = ?, done_by = ? WHERE id = ?`, [
    prev.doneAt,
    prev.doneBy,
    id,
  ]);
  if (row.next_id) return { nextId: null, nextDue: null };
  return spawnNext(tx, row, prev.doneBy, todayYmd);
}

/**
 * 되돌린다(다시 열기). 반복은 언제나 **한 줄만** 들고 있어야 한다 - 두 줄이 같은 반복을 들고
 * 있으면 둘 다 끝냈을 때 회차가 둘로 갈라진다.
 *
 *   - 끝낼 때 만든 다음 회차가 아직 손대지 않은 상태(고치지도 끝내지도 않음)면 그 회차를 지우고
 *     원래 줄을 반복째 연다. 자동으로 만든 줄이라 소프트 삭제하지 않는다 - 남기면 쓰레기다.
 *     지운 회차(deleted_at)도 손대지 않은 것으로 본다 - 반복을 원래 줄로 되돌리는 것이 맞다
 *   - 이미 손댔으면 원래 줄을 **반복 없이** 연다. 반복은 다음 회차에 살아 있다(`repeatMoved`)
 */
export async function reopenTodoRow(
  tx: Db,
  id: number,
): Promise<{ repeatMoved: boolean; prevDoneAt: string | null; prevDoneBy: string | null }> {
  const row = await lockTodo(tx, id);
  if (!row || !row.done_at) return { repeatMoved: false, prevDoneAt: null, prevDoneBy: null };
  const next = row.next_id
    ? await tx.queryOne<{ id: number; touched: 0 | 1 }>(
        `SELECT id, (updated_at IS NOT NULL OR done_at IS NOT NULL) AS touched
           FROM todo WHERE id = ? AND book_id = ? FOR UPDATE`,
        [row.next_id, BOOK_ID],
      )
    : null;
  const moved = !!next && !!Number(next.touched);
  if (next && !moved) await tx.execute(`DELETE FROM todo WHERE id = ?`, [next.id]);
  await tx.execute(
    `UPDATE todo SET done_at = NULL, done_by = NULL, next_id = NULL${moved ? ', repeat_rule = NULL' : ''}
      WHERE id = ?`,
    [id],
  );
  // 되돌리기(recompleteTodoRow)가 이 둘로 원래 끝낸 시각·사람을 되살린다
  return { repeatMoved: moved, prevDoneAt: row.done_at_utc, prevDoneBy: row.done_by };
}

/** 지우기는 소프트 삭제다. 5초 되돌리기가 restore로 살린다 */
export async function setTodoDeleted(tx: Db, id: number, deleted: boolean): Promise<void> {
  await tx.execute(
    `UPDATE todo SET deleted_at = ${deleted ? 'NOW()' : 'NULL'} WHERE id = ? AND book_id = ?`,
    [id, BOOK_ID],
  );
}
