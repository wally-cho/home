import 'server-only';
import { cache } from 'react';
import { db, BOOK_ID, type Db } from './db';
import type { LoanRow, ScheduleRow } from './types';
import { shiftYm } from './month';

export interface LoanView {
  id: number;
  name: string;
  note: string | null;
  /** 상환표가 없는 대출(신용대출: 만기일시상환) */
  flat: boolean;
  thisMonth: number | null;
  nextMonth: number | null;
  balance: number | null;
  count: number;
  endYm: string | null;
  /**
   * 최초 원금. 상환표가 있으면 1회차의 `상환후 잔액 + 원금`이다(표 값을 더할 뿐 계산하지
   * 않는다). 상환표가 없는 대출은 지금 남은 원금이다 - 그런 대출은 진행 막대를 그리지 않는다
   */
  originalPrincipal: number | null;
  rows: ScheduleRow[];
}

/** 대출 요약 한 줄. 상환표가 있으면 회차 수·마지막 달·그 달 잔액이 붙는다 */
export interface LoanSummaryRow extends LoanRow {
  n: number;
  end_ym: string | null;
  /** 그 달 이하 마지막 회차의 상환후 잔액. 상환표가 없거나 아직 시작 전이면 null */
  last_balance: number | null;
  /** 1회차의 상환후 잔액 + 원금. 상환표가 없으면 null */
  first_principal: number | null;
}

/** 상환표 창. 이번 달 앞으로 몇 달, 뒤로 몇 달 */
export type LoanWindow = number | { before: number; after: number };

/** 숫자 하나면 그 폭을 이번 달 앞뒤로 나눈다(6 = 앞 3 · 뒤 3) */
function windowOf(ym: string, w: LoanWindow): [string, string] {
  const { before, after } =
    typeof w === 'number' ? { before: Math.floor(w / 2), after: Math.ceil(w / 2) } : w;
  return [shiftYm(ym, -before), shiftYm(ym, after)];
}

/**
 * 대출 목록. 상환표는 이번 달 주변만 가져온다 - 480회차를 전부 내려보낼 이유가 없다.
 * 앱이 원리금을 계산하지 않는다. 은행이 준 표를 그대로 읽는다.
 *
 * 쿼리는 둘이고 병렬로 보낸다. 대출마다 묻던 것(1 + 2N 왕복)을 요약 하나와 창 하나로 줄였다.
 */
export const getLoans = cache(async function getLoans(
  ym: string,
  window: LoanWindow = 6,
  d: Db = db,
): Promise<LoanView[]> {
  const [from, to] = windowOf(ym, window);

  const [summary, rows] = await Promise.all([
    d.query<LoanSummaryRow>(
      `SELECT l.id, l.name, l.note, l.monthly, l.balance, l.sort_order,
              COALESCE(a.n, 0) AS n, a.end_ym, s.balance AS last_balance,
              f.balance + f.principal AS first_principal
         FROM loan l
         LEFT JOIN (SELECT loan_id, COUNT(*) AS n, MAX(ym) AS end_ym, MIN(seq) AS first_seq,
                           MAX(CASE WHEN ym <= ? THEN ym END) AS cur_ym
                      FROM loan_schedule GROUP BY loan_id) a ON a.loan_id = l.id
         LEFT JOIN loan_schedule s ON s.loan_id = l.id AND s.ym = a.cur_ym
         LEFT JOIN loan_schedule f ON f.loan_id = l.id AND f.seq = a.first_seq
        WHERE l.book_id = ?
        ORDER BY l.sort_order, l.id`,
      // 플레이스홀더 등장 순서: cur_ym 기준 ym · book_id
      [ym, BOOK_ID],
    ),
    d.query<ScheduleRow>(
      `SELECT s.loan_id, s.seq, s.ym, s.due_date, s.business_date,
              s.total, s.principal, s.interest, s.balance
         FROM loan_schedule s
         JOIN loan l ON l.id = s.loan_id
        WHERE l.book_id = ? AND s.ym BETWEEN ? AND ?
        ORDER BY s.loan_id, s.seq`,
      [BOOK_ID, from, to],
    ),
  ]);
  return foldLoans(summary, rows, ym);
});

/** 요약과 창 안의 회차를 대출별로 접는다 */
export function foldLoans(summary: LoanSummaryRow[], rows: ScheduleRow[], ym: string): LoanView[] {
  const next = shiftYm(ym, 1);
  return summary.map((l) => {
    const count = Number(l.n);
    const flat = count === 0;
    const mine = flat ? [] : rows.filter((r) => r.loan_id === l.id);
    const cur = mine.find((r) => r.ym === ym);
    const nxt = mine.find((r) => r.ym === next);
    const balance = flat ? l.balance : l.last_balance;
    return {
      id: l.id,
      name: l.name,
      note: l.note,
      flat,
      thisMonth: flat ? (l.monthly === null ? null : Number(l.monthly)) : (cur?.total ?? null),
      nextMonth: flat ? null : (nxt?.total ?? null),
      balance: balance === null || balance === undefined ? null : Number(balance),
      count,
      endYm: l.end_ym ?? null,
      originalPrincipal: flat
        ? l.balance === null
          ? null
          : Number(l.balance)
        : l.first_principal === null || l.first_principal === undefined
          ? null
          : Number(l.first_principal),
      rows: mine,
    };
  });
}

/** 이번 달에 나가는 원리금·이자의 합. 값이 없는 대출(표가 끝났거나 아직 시작 전)은 0으로 센다 */
export function loansTotalOf(loans: LoanView[]): number {
  return loans.reduce((a, l) => a + (l.thisMonth ?? 0), 0);
}

/** 한 대출의 상환표 전체(회차 순). 이 book의 대출이 아니면 빈 목록 */
export async function getLoanSchedule(loanId: number, d: Db = db): Promise<ScheduleRow[]> {
  return d.query<ScheduleRow>(
    `SELECT s.loan_id, s.seq, s.ym, s.due_date, s.business_date,
            s.total, s.principal, s.interest, s.balance
       FROM loan_schedule s
       JOIN loan l ON l.id = s.loan_id
      WHERE l.book_id = ? AND s.loan_id = ?
      ORDER BY s.seq`,
    [BOOK_ID, loanId],
  );
}

/** 계획 화면의 대출 고르기용 목록 */
export const getLoanOptions = cache(async function getLoanOptions(d: Db = db): Promise<LoanRow[]> {
  return d.query<LoanRow>(
    `SELECT id, name, note, monthly, balance, sort_order
       FROM loan WHERE book_id = ? ORDER BY sort_order, id`,
    [BOOK_ID],
  );
});
