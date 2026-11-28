/**
 * 817ef01(개편 전) getPlan · getLoans의 복사본. 새 구현과 결과가 같은지 비교하는 기준이다.
 *
 * 바꾼 곳은 둘뿐이다 - 018·019가 지운 `plan_item.method_id` 조인과 `plan_override.memo`.
 * 둘 다 결과에 쓰이지 않던 값이라(methodId는 null 고정, 예외 메모는 쓴 적이 없다)
 * 비교의 의미는 그대로다. 개편 전 스키마에서 원본 그대로 비교한 것은 운영 덤프
 * 리허설에서 했다(2026-11-28, 72개월 일치).
 */
import { query, BOOK_ID } from '@/lib/db';
import { shiftYm, today } from '@/lib/month';
import type { LoanRow, PlanGroup, PlanItem, PlanRow, ScheduleRow } from '@/lib/types';
import type { LoanView as NewLoanView } from '@/lib/loans';

/** 옛 대출 뷰. 최초 원금(originalPrincipal)은 개편 뒤에 생겼다 */
type LoanView = Omit<NewLoanView, 'originalPrincipal'>;

/** 옛 항목. regularAmount는 개편 뒤에 생겼고, 쓰이지 않던 methodId: null이 붙어 있었다 */
type LegacyPlanItem = Omit<PlanItem, 'regularAmount'> & { methodId: null };
type LegacyRow = PlanRow & {
  item_memo: string | null;
  loan_name: string | null;
  item_method: string | null;
};
export async function legacyGetPlan(ym: string): Promise<PlanGroup[]> {
  const rows = await query<LegacyRow>(
    `SELECT g.id AS group_id, g.kind, g.name AS group_name, g.is_variable, g.rail,
            gm.name AS group_method, g.method_id,
            i.id AS item_id, i.name AS item_name, i.amount AS base_amount,
            -- 그 달의 금액: 이 달만의 예외 > 그 달까지의 최신 변경값 > 최초 금액
            COALESCE(o.amount, pa.amount, i.amount) AS amount,
            o.item_id IS NOT NULL AS overridden,
            COALESCE(o.skipped, 0) AS skipped,
            i.pay_day, i.start_ym, i.end_ym, i.accrues, i.loan_id,
            i.memo AS memo, i.memo AS item_memo,
            l.name AS loan_name, s.total AS loan_suggestion,
            NULL AS item_method
       FROM plan_group g
       JOIN plan_item i        ON i.group_id = g.id AND i.archived_at IS NULL
       LEFT JOIN plan_override o ON o.item_id = i.id AND o.ym = ?
       LEFT JOIN plan_amount pa
              ON pa.item_id = i.id
             AND pa.from_ym = (SELECT MAX(x.from_ym) FROM plan_amount x
                                WHERE x.item_id = i.id AND x.from_ym <= ?)
       LEFT JOIN method gm     ON gm.id = g.method_id
       LEFT JOIN loan l        ON l.id = i.loan_id
       LEFT JOIN loan_schedule s ON s.loan_id = i.loan_id AND s.ym = ?
      WHERE g.book_id = ? AND g.archived_at IS NULL
        AND (i.start_ym IS NULL OR i.start_ym <= ?)
        AND (i.end_ym   IS NULL OR i.end_ym   >= ?)
      ORDER BY g.sort_order, g.id, i.sort_order, i.id`,
    // 플레이스홀더 등장 순서: override.ym · plan_amount.from_ym · schedule.ym
    //                        · book_id · start_ym · end_ym
    [ym, ym, ym, BOOK_ID, ym, ym],
  );

  const accrued = await getAccrued();

  const groups: PlanGroup[] = [];
  for (const r of rows) {
    let g = groups.find((x) => x.id === r.group_id);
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
      groups.push(g);
    }
    const item: LegacyPlanItem = {
      id: r.item_id,
      name: r.item_name,
      amount: r.skipped ? 0 : Number(r.amount),
      baseAmount: Number(r.base_amount),
      overridden: !!r.overridden,
      skipped: !!r.skipped,
      payDay: r.pay_day,
      startYm: r.start_ym,
      endYm: r.end_ym,
      memo: r.item_method && !r.item_name ? r.memo : r.memo,
      accrues: !!r.accrues,
      accrued: accrued.get(r.item_id) ?? 0,
      loanId: r.loan_id,
      loanSuggestion: r.loan_suggestion === null ? null : Number(r.loan_suggestion),
      methodId: null,
    };
    // 옛 모양 그대로 담는다. 비교하는 쪽이 regularAmount·methodId를 걷는다
    g.items.push(item as unknown as PlanItem);
    g.sum += item.amount;
  }
  return groups;
}

/**
 * 적립형 항목의 누적액.
 *
 * 금액이 달마다 다를 수 있으므로 시작월부터 이번 달까지 한 달씩 훑는다.
 * 기본금액 × 개월로 줄여 쓰던 계산은 금액에 시점이 생긴 뒤로 맞지 않는다.
 * 적립 항목은 몇 개뿐이고 개월도 수십 개라 훑는 비용이 문제되지 않는다.
 */
async function getAccrued(): Promise<Map<number, number>> {
  const nowYm = today().ym;
  const items = await query<{
    id: number;
    amount: number;
    start_ym: string | null;
    end_ym: string | null;
  }>(
    `SELECT id, amount, start_ym, end_ym FROM plan_item
      WHERE book_id = ? AND accrues = 1 AND archived_at IS NULL`,
    [BOOK_ID],
  );
  if (items.length === 0) return new Map();

  const ids = items.map((i) => i.id);
  const marks = new Map(ids.map((id) => [id, [] as { ym: string; amount: number }[]]));
  const overrides = new Map(
    ids.map((id) => [id, new Map<string, { amount: number | null; skipped: boolean }>()]),
  );

  // execute()는 준비된 문장이라 IN (?) 에 배열을 펼쳐주지 않는다(조용히 0행이 된다).
  // id는 DB에서 방금 읽은 정수라 그대로 박아도 안전하다
  const idList = ids.map((n) => Number(n)).join(',');

  for (const r of await query<{ item_id: number; from_ym: string; amount: number }>(
    `SELECT item_id, from_ym, amount FROM plan_amount
      WHERE item_id IN (${idList}) ORDER BY from_ym`,
  )) {
    marks.get(r.item_id)?.push({ ym: r.from_ym, amount: Number(r.amount) });
  }
  for (const r of await query<{
    item_id: number;
    ym: string;
    amount: number | null;
    skipped: 0 | 1;
  }>(`SELECT item_id, ym, amount, skipped FROM plan_override WHERE item_id IN (${idList})`)) {
    overrides.get(r.item_id)?.set(r.ym, {
      amount: r.amount === null ? null : Number(r.amount),
      skipped: !!r.skipped,
    });
  }

  const out = new Map<number, number>();
  for (const it of items) {
    if (!it.start_ym) continue;
    const last = it.end_ym && it.end_ym < nowYm ? it.end_ym : nowYm;
    const hist = marks.get(it.id) ?? [];
    const ovr = overrides.get(it.id) ?? new Map();
    let total = 0;
    for (let ym = it.start_ym; ym <= last; ym = shiftYm(ym, 1)) {
      const o = ovr.get(ym);
      if (o?.skipped) continue;
      const mark = [...hist].reverse().find((m) => m.ym <= ym);
      total += o?.amount ?? mark?.amount ?? Number(it.amount);
    }
    out.set(it.id, total);
  }
  return out;
}

export async function legacyGetLoans(ym: string, window = 6): Promise<LoanView[]> {
  const loans = await query<LoanRow>(
    `SELECT id, name, note, monthly, balance, sort_order
       FROM loan WHERE book_id = ? ORDER BY sort_order, id`,
    [BOOK_ID],
  );

  const from = shiftYm(ym, -Math.floor(window / 2));
  const to = shiftYm(ym, Math.ceil(window / 2));

  const out: LoanView[] = [];
  for (const l of loans) {
    const stats = await query<{ n: number; end_ym: string | null; last_balance: number | null }>(
      `SELECT COUNT(*) AS n, MAX(ym) AS end_ym,
              (SELECT balance FROM loan_schedule WHERE loan_id = ? AND ym <= ?
                ORDER BY ym DESC LIMIT 1) AS last_balance
         FROM loan_schedule WHERE loan_id = ?`,
      [l.id, ym, l.id],
    );
    const count = Number(stats[0]?.n ?? 0);
    const rows =
      count === 0
        ? []
        : await query<ScheduleRow>(
            `SELECT loan_id, seq, ym, due_date, business_date, total, principal, interest, balance
               FROM loan_schedule
              WHERE loan_id = ? AND ym BETWEEN ? AND ?
              ORDER BY seq`,
            [l.id, from, to],
          );

    const cur = rows.find((r) => r.ym === ym);
    const nxt = rows.find((r) => r.ym === shiftYm(ym, 1));
    out.push({
      id: l.id,
      name: l.name,
      note: l.note,
      flat: count === 0,
      thisMonth:
        count === 0 ? (l.monthly === null ? null : Number(l.monthly)) : (cur?.total ?? null),
      nextMonth: count === 0 ? null : (nxt?.total ?? null),
      balance:
        count === 0
          ? l.balance === null
            ? null
            : Number(l.balance)
          : stats[0]?.last_balance === null || stats[0]?.last_balance === undefined
            ? null
            : Number(stats[0].last_balance),
      count,
      endYm: stats[0]?.end_ym ?? null,
      rows,
    });
  }
  return out;
}
