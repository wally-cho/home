import { describe, expect, it } from 'vitest';
import { plansByDayOf, totalsOf, upcomingFrom } from '@/lib/plan';
import type { PlanGroup, PlanItem } from '@/lib/types';

// 이 함수들이 읽는 필드는 금액·결제일·이름뿐이다. 나머지 필드가 늘거나 줄어도
// 테스트가 깨지지 않게 캐스팅한다
function item(over: Partial<PlanItem> = {}): PlanItem {
  return {
    id: 1,
    name: null,
    amount: 0,
    baseAmount: 0,
    overridden: false,
    skipped: false,
    payDay: null,
    startYm: null,
    endYm: null,
    memo: null,
    accrues: false,
    accrued: 0,
    loanId: null,
    loanSuggestion: null,
    ...over,
  } as PlanItem;
}

function group(over: Partial<PlanGroup> & { items: PlanItem[] }): PlanGroup {
  const sum = over.items.reduce((a, i) => a + i.amount, 0);
  return {
    id: 1,
    kind: 'expense',
    name: '그룹',
    method: null,
    methodId: null,
    isVariable: false,
    rail: 'save',
    sum,
    ...over,
  };
}

describe('totalsOf', () => {
  it('reproduces the seed check: expense 5,144,200 and balance -144,200', () => {
    // 002_seed.sql의 그룹 합계(만원): 월급 500 / 127 + 71.42 + 124 + 2 + 30 + 40 + 40 + 80
    const groups = [
      group({ kind: 'income', items: [item({ amount: 5_000_000 })] }),
      group({ items: [item({ amount: 1_270_000 })] }),
      group({ items: [item({ amount: 714_200 })] }),
      group({ items: [item({ amount: 1_240_000 })] }),
      group({ items: [item({ amount: 20_000 })] }),
      group({ items: [item({ amount: 300_000 })] }),
      group({ items: [item({ amount: 400_000 })] }),
      group({ items: [item({ amount: 400_000 })] }),
      group({ isVariable: true, items: [item({ amount: 800_000 })] }),
    ];
    expect(totalsOf(groups)).toEqual({
      income: 5_000_000,
      expense: 5_144_200,
      budget: 800_000,
      balance: -144_200,
    });
  });

  it('returns all zeros for an empty plan', () => {
    expect(totalsOf([])).toEqual({ income: 0, expense: 0, budget: 0, balance: 0 });
  });

  it('counts the variable group both as expense and as the daily budget', () => {
    const t = totalsOf([group({ isVariable: true, items: [item({ amount: 300 })] })]);
    expect(t.expense).toBe(300);
    expect(t.budget).toBe(300);
  });
});

// 결제 예정은 getUpcoming(달을 넘는다)의 순수 부분 upcomingFrom으로 본다
describe('upcomingFrom', () => {
  const groups = [
    group({ kind: 'income', name: '월급', items: [item({ payDay: 10, amount: 5_000_000 })] }),
    group({
      name: '생활비 고정',
      method: '신한 신용',
      items: [
        item({ id: 1, name: '운전자보험', payDay: 11, amount: 20_100 }),
        item({ id: 2, name: '넷플릭스', payDay: 29, amount: 27_000 }),
        item({ id: 3, name: '지피티', payDay: 17, amount: 30_000 }),
        item({ id: 4, name: '사이드', payDay: 1, amount: 40_000 }),
        item({ id: 5, name: '날짜없음', payDay: null, amount: 1 }),
      ],
    }),
    group({ name: '주택청약', items: [item({ id: 6, name: null, payDay: 6, amount: 20_000 })] }),
  ];
  const run = (today: string, g = groups) =>
    upcomingFrom([{ ym: today.slice(0, 7), groups: g }], today, 7);
  const days = (today: string, g = groups) => run(today, g).map((u) => Number(u.ymd.slice(8)));

  it('includes payments from today up to seven days ahead, sorted, and drops the ones already passed', () => {
    expect(days('2026-09-10')).toEqual([11, 17]);
  });

  it('keeps a payment that is due today', () => {
    expect(days('2026-09-11')).toEqual([11, 17]);
  });

  it('excludes exactly eight days ahead', () => {
    // 오늘 9일: 17일은 8일 뒤
    expect(days('2026-09-09')).toEqual([11]);
  });

  it('never lists income', () => {
    expect(run('2026-09-10').some((u) => u.amount === 5_000_000)).toBe(false);
  });

  it('falls back to the group name for an unnamed item and carries the group method and item id', () => {
    const u = run('2026-09-06');
    expect(u.find((x) => x.ymd === '2026-09-06')).toMatchObject({ name: '주택청약', itemId: 6 });
    expect(u.find((x) => x.ymd === '2026-09-11')?.method).toBe('신한 신용');
  });

  // pay_day 32는 '말일'이다. 그 달의 마지막 날로 나간다
  it('never reports a day after the 31st (pay_day 32 means the last day)', () => {
    const g = [group({ items: [item({ name: '월세', payDay: 32, amount: 1 })] })];
    expect(days('2026-09-28', g)).toEqual([30]);
    expect(days('2027-02-25', g)).toEqual([28]);
  });
});

// 달력에 점을 찍을 날 = plansByDayOf의 키 (payDaysOf는 쓰는 곳이 없어 걷었다)
const payDays = (g: PlanGroup[], ym: string) => Object.keys(plansByDayOf(g, ym)).map(Number);

describe('plan days for the calendar', () => {
  it('collects expense pay days without income and without items lacking a day', () => {
    const g = [
      group({ kind: 'income', items: [item({ payDay: 25 })] }),
      group({ items: [item({ payDay: 8 }), item({ payDay: 8 }), item({ payDay: null })] }),
      group({ items: [item({ payDay: 21 })] }),
    ];
    expect(payDays(g, '2026-09').sort((a, b) => a - b)).toEqual([8, 21]);
  });

  // 말일(32)은 그 달의 마지막 칸에 점이 찍힌다
  it('never returns a day after the 31st (pay_day 32 means the last day)', () => {
    const g = [group({ items: [item({ payDay: 32 })] })];
    for (const d of payDays(g, '2026-09')) expect(d).toBeLessThanOrEqual(31);
    expect(payDays(g, '2026-09')).toEqual([30]);
    expect(payDays(g, '2028-02')).toEqual([29]);
  });

  it('leaves out an item skipped this month, in the calendar and in upcoming payments', () => {
    const g = [
      group({
        items: [
          item({ id: 1, name: '건너뜀', payDay: 11, amount: 0, skipped: true, overridden: true }),
          item({ id: 2, name: '냄', payDay: 12, amount: 5 }),
        ],
      }),
    ];
    expect(plansByDayOf(g, '2026-09')).toEqual({ 12: [{ name: '냄', method: null, amount: 5 }] });
    expect(
      upcomingFrom([{ ym: '2026-09', groups: g }], '2026-09-10', 7).map((u) => u.itemId),
    ).toEqual([2]);
  });
});
