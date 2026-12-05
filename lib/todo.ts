import 'server-only';
import { cache } from 'react';
import { db, BOOK_ID, type Db } from './db';
import type { TodoInput } from './validate';

/**
 * 할 일 영역. 둘이 같이 보는 목록이다 - 누가 할지(assignee, null = 같이)만 붙이고 끝내면 체크한다.
 *
 * 기한(due_on)·반복(repeat_rule·next_id)은 2026-12-05에 뺐다. 칸은 DB에 남아 있지만 읽지도
 * 쓰지도 않는다 - 마이그레이션 없이 되돌릴 수 있게. 남아 있는 값은 화면·정렬·허브가 보지 않는다.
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
  /** UTC 'YYYY-MM-DD HH:MM:SS'. 열린 할 일은 null */
  done_at: string | null;
  done_by: string | null;
  created_by: string | null;
}

// DATETIME을 그대로 읽으면 Date가 와서 화면으로 넘길 때 시간대가 꼬인다. UTC 문자열로 내보낸다
const COLUMNS = `id, title, memo, assignee,
  DATE_FORMAT(done_at, '%Y-%m-%d %H:%i:%s') AS done_at, done_by, created_by`;

const utc = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

function addDays(ymd: string, n: number): string {
  const t = utc(ymd);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

/* ── 읽기 ─────────────────────────────────────────────────── */

/** 열린 할 일 전부. 만든 순(오래된 것 위). 요약 화면이 읽는다 */
export const getOpenTodos = cache(async function getOpenTodos(d: Db = db): Promise<TodoRow[]> {
  return d.query<TodoRow>(
    `SELECT ${COLUMNS} FROM todo
      WHERE book_id = ? AND deleted_at IS NULL AND done_at IS NULL
      ORDER BY id`,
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

/* ── 쓰기 ─────────────────────────────────────────────────── */

async function lockTodo(
  tx: Db,
  id: number,
): Promise<{
  id: number;
  /** done_at을 UTC 문자열로. 되돌리기가 그대로 다시 넣는다. 열린 할 일은 null */
  done_at_utc: string | null;
  done_by: string | null;
} | null> {
  return tx.queryOne(
    `SELECT id, DATE_FORMAT(done_at, '%Y-%m-%d %H:%i:%s') AS done_at_utc, done_by
       FROM todo
      WHERE id = ? AND book_id = ? AND deleted_at IS NULL FOR UPDATE`,
    [id, BOOK_ID],
  );
}

export async function addTodoRow(tx: Db, who: string, t: TodoInput): Promise<number> {
  const res = await tx.execute(
    `INSERT INTO todo (book_id, title, memo, assignee, created_by) VALUES (?, ?, ?, ?, ?)`,
    [BOOK_ID, t.title, t.memo, t.assignee, who],
  );
  return res.insertId;
}

/** 고친다. updated_at은 사람이 고친 시각이다. 남아 있는 due_on·repeat_rule은 건드리지 않는다 */
export async function updateTodoRow(tx: Db, id: number, t: TodoInput): Promise<void> {
  await tx.execute(
    `UPDATE todo SET title = ?, memo = ?, assignee = ?, updated_at = NOW()
      WHERE id = ? AND book_id = ? AND deleted_at IS NULL`,
    [t.title, t.memo, t.assignee, id, BOOK_ID],
  );
}

/**
 * 끝낸다. repeat_rule이 남아 있는 옛 줄이어도 다음 회차를 만들지 않는다 - 반복은 뺐다.
 *
 * 이미 끝난 줄이면(상대가 먼저 끝냈거나 두 번 눌렀다) 아무것도 바꾸지 않고 `alreadyDone`이다.
 * 화면은 그때 되돌리기를 띄우지 않는다 - 띄우면 '되돌리기'가 상대가 끝낸 것을 다시 연다.
 */
export async function completeTodoRow(
  tx: Db,
  id: number,
  who: string,
): Promise<{ alreadyDone: boolean }> {
  const row = await lockTodo(tx, id);
  if (!row) return { alreadyDone: false };
  if (row.done_at_utc) return { alreadyDone: true };
  await tx.execute(`UPDATE todo SET done_at = NOW(), done_by = ? WHERE id = ?`, [who, id]);
  return { alreadyDone: false };
}

/**
 * '다시 열기'의 되돌리기. 다시 열기 전의 끝낸 시각과 사람(reopen이 돌려준 값)을 그대로 되살린다 -
 * 새로 끝내는 것이 아니다(상대가 끝낸 것이 '내가 끝냄'·'오늘'로 바뀌면 안 된다).
 * 이미 끝난 줄이면 아무것도 안 한다.
 */
export async function recompleteTodoRow(
  tx: Db,
  id: number,
  prev: { doneAt: string; doneBy: string },
): Promise<void> {
  const row = await lockTodo(tx, id);
  if (!row || row.done_at_utc) return;
  await tx.execute(`UPDATE todo SET done_at = ?, done_by = ? WHERE id = ?`, [
    prev.doneAt,
    prev.doneBy,
    id,
  ]);
}

/** 되돌린다(다시 열기). 되돌리기(recompleteTodoRow)가 쓸 원래 끝낸 시각·사람을 돌려준다 */
export async function reopenTodoRow(
  tx: Db,
  id: number,
): Promise<{ prevDoneAt: string | null; prevDoneBy: string | null }> {
  const row = await lockTodo(tx, id);
  if (!row || !row.done_at_utc) return { prevDoneAt: null, prevDoneBy: null };
  await tx.execute(`UPDATE todo SET done_at = NULL, done_by = NULL WHERE id = ?`, [id]);
  return { prevDoneAt: row.done_at_utc, prevDoneBy: row.done_by };
}

/** 지우기는 소프트 삭제다. 5초 되돌리기가 restore로 살린다 */
export async function setTodoDeleted(tx: Db, id: number, deleted: boolean): Promise<void> {
  await tx.execute(
    `UPDATE todo SET deleted_at = ${deleted ? 'NOW()' : 'NULL'} WHERE id = ? AND book_id = ?`,
    [id, BOOK_ID],
  );
}
