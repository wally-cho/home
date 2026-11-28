import 'server-only';
import { cache } from 'react';
import { db, BOOK_ID, type Db } from './db';
import type { CategoryRow, EntryRow, MethodRow } from './types';
import { daysInMonth, monthRange, today } from './month';
import { getMethods, getVisibleCategories } from './categories';
import { getPlan, totalsOf } from './plan';

/** 그 달 생활비 기록. 날짜 내림차순 */
export const getEntries = cache(async function getEntries(
  ym: string,
  d: Db = db,
): Promise<EntryRow[]> {
  const [from, to] = monthRange(ym);
  return d.query<EntryRow>(
    `SELECT e.id, e.amount, e.occurred_on, e.memo, e.category_id, c.name AS category_name, c.hue AS category_hue,
            e.method_id, m.name AS method_name
       FROM entry e
       JOIN category c ON c.id = e.category_id
       LEFT JOIN method m ON m.id = e.method_id
      WHERE e.book_id = ? AND e.deleted_at IS NULL
        AND e.occurred_on BETWEEN ? AND ?
      ORDER BY e.occurred_on DESC, e.id DESC`,
    [BOOK_ID, from, to],
  );
});

/** 그 달 유동 실지출 합계 */
export function spentOf(entries: EntryRow[]): number {
  return entries.reduce((a, e) => a + Number(e.amount), 0);
}

/** 일별 합계 - 달력 칸과 누적 곡선이 쓴다 */
export function byDayOf(entries: EntryRow[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const e of entries) {
    const d = Number(e.occurred_on.slice(8, 10));
    m.set(d, (m.get(d) ?? 0) + Number(e.amount));
  }
  return m;
}

/**
 * 카테고리 순서 - 최근 쓴 것 먼저.
 *
 * category.last_used_at 컬럼으로 비정규화하고 싶어지겠지만 하지 않는다.
 * 쓰기마다 UPDATE가 하나 더 붙고, 이 규모에서 GROUP BY가 느려질 일이 없다.
 */
export const categoryOrder = cache(async function categoryOrder(d: Db = db): Promise<number[]> {
  const rows = await d.query<{ category_id: number }>(
    `SELECT e.category_id, MAX(e.id) AS last_used
       FROM entry e
      WHERE e.book_id = ? AND e.deleted_at IS NULL
      GROUP BY e.category_id
      ORDER BY last_used DESC`,
    [BOOK_ID],
  );
  return rows.map((r) => r.category_id);
});

/** 카테고리별 그 달 사용액 - 기록을 읽지 않는 화면(설정, '이번 달' 기준)이 쓴다 */
export const usageByCategory = cache(async function usageByCategory(
  ym: string,
  d: Db = db,
): Promise<Map<number, number>> {
  const [from, to] = monthRange(ym);
  const rows = await d.query<{ category_id: number; total: number }>(
    `SELECT category_id, SUM(amount) AS total
       FROM entry
      WHERE book_id = ? AND deleted_at IS NULL AND occurred_on BETWEEN ? AND ?
      GROUP BY category_id`,
    [BOOK_ID, from, to],
  );
  return new Map(rows.map((r) => [r.category_id, Number(r.total)]));
});

export interface CategoryStat {
  total: number;
  count: number;
}

/** 카테고리별 합계와 건수 - 이미 읽은 기록으로 센다 */
export function categoryStatsFrom(entries: EntryRow[]): Map<number, CategoryStat> {
  const m = new Map<number, CategoryStat>();
  for (const e of entries) {
    const s = m.get(e.category_id) ?? { total: 0, count: 0 };
    s.total += Number(e.amount);
    s.count += 1;
    m.set(e.category_id, s);
  }
  return m;
}

/** 카테고리별 그 달 합계와 건수 - 기록의 카테고리 칩이 쓴다 */
export const categoryStatsOf = cache(async function categoryStatsOf(
  ym: string,
  d: Db = db,
): Promise<Map<number, CategoryStat>> {
  const [from, to] = monthRange(ym);
  const rows = await d.query<{ category_id: number; total: number; n: number }>(
    `SELECT category_id, SUM(amount) AS total, COUNT(*) AS n
       FROM entry
      WHERE book_id = ? AND deleted_at IS NULL AND occurred_on BETWEEN ? AND ?
      GROUP BY category_id`,
    [BOOK_ID, from, to],
  );
  return new Map(rows.map((r) => [r.category_id, { total: Number(r.total), count: Number(r.n) }]));
});

/**
 * 그 달 1일부터 `day`일까지 쓴 돈. 홈의 "지난달 이맘때보다" 줄이 지난달에 대고 부른다.
 * 그 달이 더 짧으면 말일까지다(3월 31일에 2월을 물으면 2월 말일까지).
 */
export const spentUntil = cache(async function spentUntil(
  ym: string,
  day: number,
  d: Db = db,
): Promise<number> {
  const last = Math.max(1, Math.min(Math.trunc(day), daysInMonth(ym)));
  const row = await d.queryOne<{ s: number | null }>(
    `SELECT SUM(amount) AS s FROM entry
      WHERE book_id = ? AND deleted_at IS NULL AND occurred_on BETWEEN ? AND ?`,
    [BOOK_ID, `${ym}-01`, `${ym}-${String(last).padStart(2, '0')}`],
  );
  return Number(row?.s ?? 0);
});

/**
 * 카테고리마다 자주 쓴 메모. 기록 시트의 추천 칩이다 - 한글 자판 입력을 칩 한 번으로.
 *
 * 최근 180일, 메모가 있는 기록을 메모별로 묶어 `횟수 DESC, 최근 DESC`로 카테고리마다
 * 상위 `limit`개. 카테고리는 화면에서 바뀌므로 전부 한 번에 내려준다(7 x 8 = 56개).
 * 숨긴 카테고리의 메모는 보내지 않는다 - 입력 격자에 없는 카테고리다.
 * 180일 범위가 `idx_entry_month (book_id, deleted_at, occurred_on, id)`를 타므로 인덱스를
 * 더하지 않았다(EXPLAIN으로 확인, 범위 스캔 후 임시 테이블 정렬 - 수백 행이다).
 */
export const memoSuggestionsByCategory = cache(async function memoSuggestionsByCategory(
  limit = 8,
  d: Db = db,
): Promise<Record<number, string[]>> {
  const n = Math.max(1, Math.min(20, Math.trunc(limit)));
  const rows = await d.query<{ category_id: number; memo: string }>(
    `SELECT category_id, memo FROM (
       SELECT e.category_id, e.memo,
              ROW_NUMBER() OVER (PARTITION BY e.category_id
                                 ORDER BY COUNT(*) DESC, MAX(e.occurred_on) DESC, MAX(e.id) DESC) AS rn
         FROM entry e
         JOIN category c ON c.id = e.category_id AND c.hidden_at IS NULL
        WHERE e.book_id = ? AND e.deleted_at IS NULL AND e.occurred_on >= ?
          AND e.memo IS NOT NULL AND e.memo <> ''
        GROUP BY e.category_id, e.memo
     ) x
     WHERE rn <= ${n}
     ORDER BY category_id, rn`,
    [BOOK_ID, shiftYmd(today().ymd, -180)],
  );
  const out: Record<number, string[]> = {};
  for (const r of rows) (out[r.category_id] ??= []).push(r.memo);
  return out;
});

function shiftYmd(ymd: string, days: number): string {
  const t = new Date(`${ymd}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

/** LIKE 패턴에 넣을 사용자 입력. `%`·`_`가 와일드카드로 먹지 않게 `!`로 막는다 */
export function likeOf(term: string): string {
  return `%${term.replace(/[!%_]/g, (c) => `!${c}`)}%`;
}

/**
 * 기록 검색. 모든 달에서 메모·카테고리 이름·지급 수단 이름을 찾는다.
 * 숫자만(쉼표 허용) 넣으면 그 금액과 정확히 같은 기록도 찾는다. 최근 것부터 `limit`건.
 *
 * 1,300행 남짓이라 풀 스캔이다. FULLTEXT는 한글 ngram 파서가 따로 필요하고 이 규모에서
 * 얻는 것이 없다.
 */
export async function searchEntries(q: string, limit = 200, d: Db = db): Promise<EntryRow[]> {
  // 글자 단위로 자른다. UTF-16 단위로 자르면 이모지가 반으로 갈린다
  const term = typeof q === 'string' ? [...q.trim()].slice(0, 40).join('') : '';
  if (!term) return [];
  const n = Math.max(1, Math.min(500, Math.trunc(limit)));
  const amount = /^[\d,]+$/.test(term) ? Number(term.replace(/,/g, '')) : null;
  const like = likeOf(term);
  const params: (string | number)[] = [BOOK_ID, like, like, like];
  if (amount !== null) params.push(amount);
  return d.query<EntryRow>(
    `SELECT e.id, e.amount, e.occurred_on, e.memo, e.category_id, c.name AS category_name, c.hue AS category_hue,
            e.method_id, m.name AS method_name
       FROM entry e
       JOIN category c ON c.id = e.category_id
       LEFT JOIN method m ON m.id = e.method_id
      WHERE e.book_id = ? AND e.deleted_at IS NULL
        AND (e.memo LIKE ? ESCAPE '!' OR c.name LIKE ? ESCAPE '!' OR m.name LIKE ? ESCAPE '!'
             ${amount !== null ? 'OR e.amount = ?' : ''})
      ORDER BY e.occurred_on DESC, e.id DESC
      LIMIT ${n}`,
    params,
  );
}

export interface EntryContext {
  /** 입력 격자에 보일 카테고리(숨긴 것 제외) */
  categories: CategoryRow[];
  methods: MethodRow[];
  /** 최근 쓴 카테고리 id 순서 */
  order: number[];
  /** 카테고리별 추천 메모 */
  memos: Record<number, string[]>;
  /** 새 기록의 기본 지급 수단 = 계획의 유동 예산 그룹이 쓰는 수단 */
  defaultMethodId: number | null;
  /** 그 달 유동 예산과 쓴 돈. 남은 돈 = budget - spent (음수면 넘음) */
  budget: number;
  spent: number;
  budgetLeft: number;
}

/**
 * 기록 시트가 필요한 것 전부. 영역 레이아웃(가계부 어디서나 [+])과 허브의 빠른 실행이 쓴다.
 * 쿼리 여섯 개를 한 번에 병렬로 보낸다.
 */
export const getEntryContext = cache(async function getEntryContext(
  ym: string,
  d: Db = db,
): Promise<EntryContext> {
  const [categories, methods, order, stats, memos, groups] = await Promise.all([
    getVisibleCategories(d),
    getMethods(d),
    categoryOrder(d),
    categoryStatsOf(ym, d),
    memoSuggestionsByCategory(8, d),
    getPlan(ym, { db: d }),
  ]);
  let spent = 0;
  for (const s of stats.values()) spent += s.total;
  const { budget } = totalsOf(groups);
  return {
    categories,
    methods,
    order,
    memos,
    defaultMethodId: groups.find((g) => g.isVariable)?.methodId ?? null,
    budget,
    spent,
    budgetLeft: budget - spent,
  };
});
