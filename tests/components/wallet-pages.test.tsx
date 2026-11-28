import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const m = vi.hoisted(() => ({
  user: 'u1' as string | null,
  cookie: undefined as string | undefined,
  getPlan: vi.fn(),
  getEntries: vi.fn(),
  searchEntries: vi.fn(),
  spentUntil: vi.fn(),
  getMethods: vi.fn(),
  getLoanOptions: vi.fn(),
  getLoans: vi.fn(),
}));

vi.mock('@/auth', () => ({ currentUser: async () => m.user }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (m.cookie ? { value: m.cookie } : undefined) }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/plan', async (orig) => ({
  ...(await orig<typeof import('@/lib/plan')>()),
  getPlan: m.getPlan,
}));
vi.mock('@/lib/entries', async (orig) => ({
  ...(await orig<typeof import('@/lib/entries')>()),
  getEntries: m.getEntries,
  searchEntries: m.searchEntries,
  spentUntil: m.spentUntil,
}));
vi.mock('@/lib/categories', () => ({ getMethods: m.getMethods }));
vi.mock('@/lib/loans', async (orig) => ({
  ...(await orig<typeof import('@/lib/loans')>()),
  getLoans: m.getLoans,
  getLoanOptions: m.getLoanOptions,
}));
vi.mock('@/lib/month', async (orig) => {
  const real = await orig<typeof import('@/lib/month')>();
  return { ...real, today: () => ({ y: 2026, m: 11, d: 28, ymd: '2026-11-28', ym: '2026-11' }) };
});
// 화면은 따로 시험한다. 여기서는 페이지가 무엇을 읽어 무엇을 넘기는지만 본다
vi.mock('@/components/wallet/LogScreen', () => ({ LogScreen: () => null }));
vi.mock('@/components/PlanScreen', () => ({ PlanScreen: () => null }));
vi.mock('@/components/LoansScreen', () => ({ LoansScreen: () => null }));

import LogPage from '@/app/wallet/log/page';
import PlanPage from '@/app/wallet/plan/page';
import LoansPage from '@/app/wallet/loans/page';
import type { EntryRow, PlanGroup } from '@/lib/types';

const groups: PlanGroup[] = [
  {
    id: 1,
    kind: 'income',
    name: '월급',
    method: null,
    methodId: null,
    isVariable: false,
    rail: 'income',
    items: [],
    sum: 5_000_000,
  },
  {
    id: 2,
    kind: 'expense',
    name: '생활비 유동',
    method: '체크',
    methodId: 1,
    isVariable: true,
    rail: 'var',
    sum: 600_000,
    items: [
      {
        id: 21,
        name: null,
        amount: 600_000,
        baseAmount: 600_000,
        regularAmount: 600_000,
        overridden: false,
        skipped: false,
        payDay: 12,
        startYm: null,
        endYm: null,
        memo: null,
        accrues: false,
        accrued: 0,
        loanId: null,
        loanSuggestion: null,
      },
    ],
  },
];

const e = (id: number, cat: number, name: string, amount: number): EntryRow => ({
  id,
  amount,
  occurred_on: '2026-11-20',
  memo: null,
  category_id: cat,
  category_name: name,
  category_hue: cat,
  method_id: 1,
  method_name: '체크',
});

const props = (el: unknown) => (el as ReactElement<Record<string, unknown>>).props;
const sp = <T,>(v: T) => ({ searchParams: Promise.resolve(v) });

beforeEach(() => {
  m.user = 'u1';
  m.cookie = undefined;
  m.getPlan.mockResolvedValue(groups);
  m.getEntries.mockResolvedValue([
    e(1, 2, '카페', 3000),
    e(2, 1, '식비', 9000),
    e(3, 2, '카페', 4000),
  ]);
  m.searchEntries.mockResolvedValue([e(9, 1, '식비', 1000)]);
  m.spentUntil.mockResolvedValue(416_000);
  m.getMethods.mockResolvedValue([{ id: 1, name: '체크', sort_order: 1 }]);
  m.getLoanOptions.mockResolvedValue([
    { id: 7, name: '주택대출', note: null, monthly: null, balance: null, sort_order: 1 },
  ]);
  m.getLoans.mockResolvedValue([{ thisMonth: 300_000 }, { thisMonth: null }]);
  for (const f of [m.getPlan, m.getEntries, m.searchEntries, m.spentUntil, m.getLoans])
    f.mockClear();
});

describe('log page', () => {
  it('sends a signed-out visitor to login', async () => {
    m.user = null;
    await expect(LogPage(sp({}))).rejects.toThrow('REDIRECT /login');
  });

  it('reads the month, builds category chips largest first, and does not search without q', async () => {
    m.cookie = '2026-10';
    const p = props(await LogPage(sp({})));
    expect(m.getEntries).toHaveBeenCalledWith('2026-10');
    expect(m.searchEntries).not.toHaveBeenCalled();
    expect(p.ym).toBe('2026-10');
    expect(p.todayYmd).toBe('2026-11-28');
    expect(p.budget).toBe(600_000);
    expect(p.spent).toBe(16_000);
    expect(p.q).toBe('');
    expect(p.results).toBeNull();
    expect(p.chips).toEqual([
      { id: 1, name: '식비', hue: 1, total: 9000, count: 1 },
      { id: 2, name: '카페', hue: 2, total: 7000, count: 2 },
    ]);
    expect(p.plansByDay).toEqual({
      12: [{ name: '생활비 유동', method: '체크', amount: 600_000 }],
    });
  });

  it('searches all months with a trimmed, capped query; URL month wins', async () => {
    const p = props(await LogPage(sp({ m: '2026-09', q: `  ${'가'.repeat(50)} ` })));
    expect(m.getEntries).toHaveBeenCalledWith('2026-09');
    expect(m.searchEntries).toHaveBeenCalledWith('가'.repeat(40));
    expect(p.results).toHaveLength(1);
  });

  it('ignores a repeated q param', async () => {
    const p = props(await LogPage(sp({ q: ['a', 'b'] })));
    expect(p.q).toBe('');
    expect(m.searchEntries).not.toHaveBeenCalled();
  });

  it('breaks chip ties by id and survives a missing hue', async () => {
    m.getEntries.mockResolvedValue([
      { ...e(1, 5, '교통', 1000), category_hue: undefined },
      e(2, 3, '장보기', 1000),
    ]);
    const p = props(await LogPage(sp({})));
    expect((p.chips as { id: number; hue: unknown }[]).map((c) => [c.id, c.hue])).toEqual([
      [3, 3],
      [5, null],
    ]);
  });
});

describe('plan page', () => {
  it('sends a signed-out visitor to login', async () => {
    m.user = null;
    await expect(PlanPage(sp({}))).rejects.toThrow('REDIRECT /login');
  });

  it('passes totals, spent, options and the deep-linked item', async () => {
    const p = props(await PlanPage(sp({ m: '2026-12', item: '21' })));
    expect(m.getPlan).toHaveBeenCalledWith('2026-12');
    expect(m.spentUntil).toHaveBeenCalledWith('2026-12', 31);
    expect(p.totals).toEqual({
      income: 5_000_000,
      expense: 600_000,
      budget: 600_000,
      balance: 4_400_000,
    });
    expect(p.spent).toBe(416_000);
    expect(p.methods).toEqual([{ id: 1, name: '체크' }]);
    expect(p.loans).toEqual([{ id: 7, name: '주택대출' }]);
    expect(p.focusItemId).toBe(21);
  });

  it('ignores a malformed item param', async () => {
    expect(props(await PlanPage(sp({ item: '2x' }))).focusItemId).toBeNull();
    expect(props(await PlanPage(sp({}))).focusItemId).toBeNull();
  });
});

describe('loans page', () => {
  it('sends a signed-out visitor to login', async () => {
    m.user = null;
    await expect(LoansPage(sp({}))).rejects.toThrow('REDIRECT /login');
  });

  it('reads a -2..+9 window and totals this month', async () => {
    const p = props(await LoansPage(sp({ m: '2026-11', loan: '7' })));
    expect(m.getLoans).toHaveBeenCalledWith('2026-11', { before: 2, after: 9 });
    expect(p.total).toBe(300_000);
    expect(p.focusLoanId).toBe(7);
    expect(props(await LoansPage(sp({ loan: 'x' }))).focusLoanId).toBeNull();
  });
});
