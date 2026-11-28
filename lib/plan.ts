import 'server-only';
import { cache } from 'react';
import { db, BOOK_ID, type Db } from './db';
import type { PlanGroup, PlanItem, PlanRow } from './types';
import { payDayOf, shiftYm, today } from './month';

/**
 * 특정 달의 계획.
 *
 * 쿼리 하나가 /plan 과 홈의 계획 부분을 다 만든다. 합계와 잔액은 이 결과를
 * 앱에서 접어서 계산한다 - SQL로 그룹 합계와 총계를 동시에 내려면 ROLLUP이
 * 필요하고, 행 스무 개짜리에 그건 과하다. 적립 누적액 쿼리와 함께 병렬로 보낸다.
 *
 * `nowYm`은 적립 누적을 어디까지 셀지다. 테스트가 고정하려고 받는다.
 */
export function getPlan(ym: string, opts: { nowYm?: string; db?: Db } = {}): Promise<PlanGroup[]> {
  // 요청 안에서 한 번만 돈다. cache는 인자의 같음으로 묶어서 옵션 객체를 넘기면(매번 새 객체)
  // 묶이지 않는다. 그래서 풀로 오늘 기준을 읽는 길은 월 하나만 키로 삼는 쪽으로 보낸다 -
  // 허브와 getEntryContext가 `{ db }`로 불러도 레이아웃·페이지의 getPlan(ym)과 묶인다
  if ((opts.db === undefined || opts.db === db) && opts.nowYm === undefined) return planOnce(ym);
  return loadPlan(ym, opts.db ?? db, opts.nowYm);
}

const planOnce = cache((ym: string) => loadPlan(ym, db, undefined));

async function loadPlan(ym: string, d: Db, nowYm: string | undefined): Promise<PlanGroup[]> {
  const [rows, acc] = await Promise.all([
    d.query<PlanRow>(
      `SELECT g.id AS group_id, g.kind, g.name AS group_name, g.is_variable, g.rail,
              gm.name AS group_method, g.method_id,
              i.id AS item_id, i.name AS item_name, i.amount AS base_amount,
              -- 그 달의 금액: 이 달만의 예외 > 그 달까지의 최신 변경값 > 최초 금액
              COALESCE(o.amount, pa.amount, i.amount) AS amount,
              -- '이 달만' 예외를 뺀 평소 금액. 플레이스홀더 없음 - pa는 이미 조인돼 있다
              COALESCE(pa.amount, i.amount) AS regular_amount,
              o.item_id IS NOT NULL AS overridden,
              COALESCE(o.skipped, 0) AS skipped,
              i.pay_day, i.start_ym, i.end_ym, i.accrues, i.loan_id, i.memo,
              s.total AS loan_suggestion
         FROM plan_group g
         JOIN plan_item i        ON i.group_id = g.id AND i.book_id = g.book_id
                                AND i.archived_at IS NULL
         LEFT JOIN plan_override o ON o.item_id = i.id AND o.ym = ?
         LEFT JOIN plan_amount pa
                ON pa.item_id = i.id
               AND pa.from_ym = (SELECT MAX(x.from_ym) FROM plan_amount x
                                  WHERE x.item_id = i.id AND x.from_ym <= ?)
         LEFT JOIN method gm     ON gm.id = g.method_id
         LEFT JOIN loan_schedule s ON s.loan_id = i.loan_id AND s.ym = ?
        WHERE g.book_id = ? AND g.archived_at IS NULL
          AND (i.start_ym IS NULL OR i.start_ym <= ?)
          AND (i.end_ym   IS NULL OR i.end_ym   >= ?)
        ORDER BY g.sort_order, g.id, i.sort_order, i.id`,
      // 플레이스홀더 등장 순서: override.ym · plan_amount.from_ym · schedule.ym
      //                        · book_id · start_ym · end_ym
      // 조인을 더하면 이 순서를 다시 센다. 플레이스홀더 없는 조인 조건만 더해 왔다
      [ym, ym, ym, BOOK_ID, ym, ym],
    ),
    d.query<AccrualRow>(
      // 적립 항목과 그 금액 이력·예외를 한 번에. 첫 SELECT는 LEFT JOIN이라 금액 변경이
      // 없는 항목도 ym = NULL 한 줄로 온다 - 그 줄이 곧 "기본 정보만 있는 항목"이다.
      // IN (?) 목록을 만들지 않는다(준비된 문장에서 배열은 조용히 0행이 된다)
      `SELECT i.id AS item_id, i.amount AS base, i.start_ym, i.end_ym,
              'a' AS src, pa.from_ym AS ym, pa.amount, 0 AS skipped
         FROM plan_item i
         LEFT JOIN plan_amount pa ON pa.item_id = i.id
        WHERE i.book_id = ? AND i.accrues = 1 AND i.archived_at IS NULL
       UNION ALL
       SELECT i.id, i.amount, i.start_ym, i.end_ym,
              'o', o.ym, o.amount, o.skipped
         FROM plan_item i
         JOIN plan_override o ON o.item_id = i.id
        WHERE i.book_id = ? AND i.accrues = 1 AND i.archived_at IS NULL`,
      [BOOK_ID, BOOK_ID],
    ),
  ]);
  return foldPlan(rows, accruedOf(acc, nowYm ?? today().ym));
}

/** 조인 결과를 그룹 → 항목으로 접는다. 순서는 쿼리 순서 그대로다 */
export function foldPlan(rows: PlanRow[], accrued: Map<number, number>): PlanGroup[] {
  const groups: PlanGroup[] = [];
  const byId = new Map<number, PlanGroup>();
  for (const r of rows) {
    let g = byId.get(r.group_id);
    if (!g) {
      g = {
        id: r.group_id,
        kind: r.kind,
        name: r.group_name,
        method: r.group_method,
        methodId: r.method_id,
        isVariable: !!r.is_variable,
        rail: r.rail,
        items: [],
        sum: 0,
      };
      byId.set(r.group_id, g);
      groups.push(g);
    }
    const item: PlanItem = {
      id: r.item_id,
      name: r.item_name,
      amount: r.skipped ? 0 : Number(r.amount),
      baseAmount: Number(r.base_amount),
      // 건너뛴 달에도 평소 금액은 평소 금액이다. 0은 amount가 맡는다
      regularAmount: Number(r.regular_amount),
      overridden: !!r.overridden,
      skipped: !!r.skipped,
      payDay: r.pay_day,
      startYm: r.start_ym,
      endYm: r.end_ym,
      memo: r.memo,
      accrues: !!r.accrues,
      accrued: accrued.get(r.item_id) ?? 0,
      loanId: r.loan_id,
      loanSuggestion: r.loan_suggestion === null ? null : Number(r.loan_suggestion),
    };
    g.items.push(item);
    g.sum += item.amount;
  }
  return groups;
}

/** 적립 계산용 한 줄. `src`가 'a'면 plan_amount, 'o'면 plan_override다 */
export interface AccrualRow {
  item_id: number;
  base: number;
  start_ym: string | null;
  end_ym: string | null;
  src: 'a' | 'o';
  ym: string | null;
  amount: number | null;
  skipped: 0 | 1;
}

/**
 * 적립형 항목의 누적액.
 *
 * 금액이 달마다 다를 수 있으므로 시작월부터 이번 달까지 한 달씩 훑는다.
 * 기본금액 × 개월로 줄여 쓰던 계산은 금액에 시점이 생긴 뒤로 맞지 않는다.
 * 적립 항목은 몇 개뿐이고 개월도 수십 개라 훑는 비용이 문제되지 않는다.
 */
export function accruedOf(rows: AccrualRow[], nowYm: string): Map<number, number> {
  const items = new Map<
    number,
    {
      base: number;
      start: string | null;
      end: string | null;
      marks: { ym: string; amount: number }[];
      ovr: Map<string, { amount: number | null; skipped: boolean }>;
    }
  >();
  for (const r of rows) {
    let it = items.get(r.item_id);
    if (!it) {
      it = { base: Number(r.base), start: r.start_ym, end: r.end_ym, marks: [], ovr: new Map() };
      items.set(r.item_id, it);
    }
    if (r.ym === null) continue;
    if (r.src === 'a') it.marks.push({ ym: r.ym, amount: Number(r.amount) });
    else
      it.ovr.set(r.ym, {
        amount: r.amount === null ? null : Number(r.amount),
        skipped: !!Number(r.skipped),
      });
  }

  const out = new Map<number, number>();
  for (const [id, it] of items) {
    if (!it.start) continue;
    it.marks.sort((a, b) => (a.ym < b.ym ? -1 : a.ym > b.ym ? 1 : 0));
    const last = it.end && it.end < nowYm ? it.end : nowYm;
    let total = 0;
    for (let ym = it.start; ym <= last; ym = shiftYm(ym, 1)) {
      const o = it.ovr.get(ym);
      if (o?.skipped) continue;
      let mark: number | undefined;
      for (const m of it.marks) if (m.ym <= ym) mark = m.amount;
      total += o?.amount ?? mark ?? it.base;
    }
    out.set(id, total);
  }
  return out;
}

/**
 * 그룹마다 지급 수단. 설정 화면이 "이 수단을 어느 그룹이 쓰나"를 보여줄 때 쓴다.
 * 계획 전체(getPlan)를 부를 필요가 없다.
 */
export const getGroupMethods = cache(async function getGroupMethods(
  d: Db = db,
): Promise<{ id: number; name: string; method_id: number | null }[]> {
  return d.query(
    `SELECT id, name, method_id FROM plan_group
      WHERE book_id = ? AND archived_at IS NULL
      ORDER BY sort_order, id`,
    [BOOK_ID],
  );
});

export interface PlanTotals {
  income: number;
  expense: number;
  budget: number;
  balance: number;
}

export function totalsOf(groups: PlanGroup[]): PlanTotals {
  let income = 0;
  let expense = 0;
  let budget = 0;
  for (const g of groups) {
    if (g.kind === 'income') income += g.sum;
    else expense += g.sum;
    if (g.isVariable) budget += g.sum;
  }
  return { income, expense, budget, balance: income - expense };
}

/** 날짜까지 붙은 결제 예정. 달을 넘는 창에서 쓴다 */
export interface UpcomingPayment {
  itemId: number;
  /** 'YYYY-MM-DD'. 말일(32)은 그 달의 마지막 날로 풀었다 */
  ymd: string;
  name: string;
  method: string | null;
  amount: number;
}

function addDays(ymd: string, days: number): string {
  const t = new Date(`${ymd}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

/**
 * 오늘부터 `days`일 뒤까지의 결제 예정(순수 함수). 달마다 그 달의 계획으로 푼다 -
 * 금액도 결제일도 달마다 다를 수 있다. 수입과 건너뛴 항목은 뺀다. 날짜·이름 순.
 */
export function upcomingFrom(
  plans: { ym: string; groups: PlanGroup[] }[],
  todayYmd: string,
  days: number,
): UpcomingPayment[] {
  const last = addDays(todayYmd, days);
  const out: UpcomingPayment[] = [];
  for (const { ym, groups } of plans) {
    for (const g of groups) {
      if (g.kind === 'income') continue;
      for (const it of g.items) {
        if (!it.payDay || it.skipped) continue;
        const ymd = `${ym}-${String(payDayOf(ym, it.payDay)).padStart(2, '0')}`;
        if (ymd < todayYmd || ymd > last) continue;
        out.push({
          itemId: it.id,
          ymd,
          name: it.name ?? g.name,
          method: g.method,
          amount: it.amount,
        });
      }
    }
  }
  return out.sort((a, b) =>
    a.ymd === b.ymd ? a.name.localeCompare(b.name) : a.ymd < b.ymd ? -1 : 1,
  );
}

/**
 * 결제 예정 - 오늘부터 `days`일(오늘 포함, 지난 것은 빼고). **달을 넘는다.** 11월 28일이면
 * 12월 1일 결제도 나와야 한다. 창이 걸치는 달마다 그 달 계획을 읽는다(요청 안에서는 캐시된다).
 */
export async function getUpcoming(todayYmd: string, days = 7, d?: Db): Promise<UpcomingPayment[]> {
  const months: string[] = [];
  for (
    let ym = todayYmd.slice(0, 7);
    ym <= addDays(todayYmd, days).slice(0, 7);
    ym = shiftYm(ym, 1)
  ) {
    months.push(ym);
  }
  const plans = await Promise.all(
    months.map(async (ym) => ({ ym, groups: await getPlan(ym, d ? { db: d } : {}) })),
  );
  return upcomingFrom(plans, todayYmd, days);
}

export interface DayPlan {
  name: string;
  method: string | null;
  amount: number;
}

/**
 * 날짜별 계획 결제(수입·건너뛴 항목 제외). 날짜를 탭하면 기록과 함께 보이고, 키가 곧 달력에
 * 점을 찍을 날이다. 말일(32)은 그 달의 마지막 날로 들어간다
 */
export function plansByDayOf(groups: PlanGroup[], ym: string): Record<number, DayPlan[]> {
  const out: Record<number, DayPlan[]> = {};
  for (const g of groups) {
    if (g.kind === 'income') continue;
    for (const it of g.items) {
      if (!it.payDay || it.skipped) continue;
      (out[payDayOf(ym, it.payDay)] ??= []).push({
        name: it.name ?? g.name,
        method: g.method,
        amount: it.amount,
      });
    }
  }
  return out;
}
