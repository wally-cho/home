import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
type Result = { ok: true; data: unknown } | { ok: false; error: string };
const a = vi.hoisted(() => ({
  saveFlatLoan: vi.fn<(input: unknown) => Promise<Result>>(async () => ({
    ok: true,
    data: undefined,
  })),
  fetchLoanSchedule: vi.fn<(id: number) => Promise<Result>>(async () => ({ ok: true, data: [] })),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: nav.replace }) }));
vi.mock('@/lib/actions', () => a);

import { LoansScreen, paidCount, type LoansData } from '@/components/LoansScreen';
import { ToastProvider } from '@/components/ui/Toast';
import type { LoanView } from '@/lib/loans';
import type { ScheduleRow } from '@/lib/types';

const sched = (seq: number, ym: string, over: Partial<ScheduleRow> = {}): ScheduleRow => ({
  loan_id: 1,
  seq,
  ym,
  due_date: `${ym}-08`,
  business_date: `${ym}-08`,
  total: 340_000 + seq * 440,
  principal: 130_000,
  interest: 210_000,
  balance: 75_000_000 - seq * 130_000,
  ...over,
});

const window12 = [
  sched(36, '2026-09'),
  sched(37, '2026-10', { business_date: '2026-10-10' }),
  sched(38, '2026-11'),
  sched(39, '2026-12'),
  sched(40, '2027-01'),
];

const loan = (over: Partial<LoanView> = {}): LoanView => ({
  id: 1,
  name: '주택대출 A',
  note: null,
  flat: false,
  thisMonth: 356_720,
  nextMonth: 357_160,
  balance: 70_060_000,
  count: 360,
  endYm: '2053-08',
  originalPrincipal: 80_000_000,
  rows: window12,
  ...over,
});

const flat = (over: Partial<LoanView> = {}): LoanView => ({
  id: 3,
  name: '신용대출',
  note: '만기일시상환 · 매월 이자만',
  flat: true,
  thisMonth: 90_000,
  nextMonth: null,
  balance: 25_000_000,
  count: 0,
  endYm: null,
  originalPrincipal: 25_000_000,
  rows: [],
  ...over,
});

const props = (over: Partial<LoansData> = {}): LoansData => ({
  ym: '2026-11',
  loans: [loan(), flat()],
  total: 446_720,
  focusLoanId: null,
  ...over,
});

const view = (p: LoansData = props()) =>
  render(
    <ToastProvider>
      <LoansScreen {...p} />
    </ToastProvider>,
  );
const flush = () => act(async () => {});

beforeEach(() => {
  nav.replace.mockClear();
  a.saveFlatLoan.mockClear();
  a.fetchLoanSchedule.mockClear();
});

describe('LoansScreen', () => {
  it('leads with this month repayment and the principal left', () => {
    view();
    const hero = document.querySelector('.ui-hero')!;
    expect(hero).toHaveTextContent('이번 달 상환');
    expect(hero.querySelector('.ui-hero-value')).toHaveTextContent('44.7만');
    // 7,006만 + 2,500만
    expect(hero.querySelector('.ui-hero-sub')).toHaveTextContent('남은 원금 9,506만');
  });

  it('shows a scheduled loan card with progress and three numbers', () => {
    view();
    const card = document.getElementById('loan-1')!;
    expect(card).toHaveTextContent('주택대출 A');
    expect(card).toHaveTextContent('38/360회');
    // (8,000만 - 7,006만) / 8,000만 = 12.4%
    expect(card).toHaveTextContent('12.4% 상환');
    expect(within(card).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '9940000');
    expect(card).toHaveTextContent('이번 달35.67만');
    expect(card).toHaveTextContent('다음 달35.72만');
    expect(card).toHaveTextContent('남은 원금7,006만');
    // 접혀 있으면 표가 DOM에 없다
    expect(card.querySelector('table')).toBeNull();
  });

  it('shows dashes for missing numbers and no bar without an original principal', () => {
    view(
      props({
        loans: [loan({ thisMonth: null, nextMonth: null, balance: null, originalPrincipal: null })],
      }),
    );
    const card = document.getElementById('loan-1')!;
    expect(card.querySelector('.ui-progress')).toBeNull();
    expect(card.querySelectorAll('.ln-box-v')[0]).toHaveTextContent('-');
    expect(card.querySelectorAll('.ln-box-v')[2]).toHaveTextContent('-');
  });

  it('expands the 12-row window with five columns, highlights this month and marks shifted days', () => {
    view();
    fireEvent.click(screen.getByRole('button', { name: '회차 보기' }));
    const table = screen.getByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['회차', '납부일', '원리금', '이자', '잔액']);
    const now = table.querySelector('tr.is-now')!;
    expect(now).toHaveTextContent('3811-08');
    const shifted = table.querySelector('td.is-shift')!;
    expect(shifted).toHaveTextContent('10-10*');
    expect(screen.getByText('* 주말이라 밀린 날')).toBeInTheDocument();
    // 해가 바뀌는 자리에 해 한 줄
    expect([...table.querySelectorAll('.ln-year')].map((r) => r.textContent)).toEqual([
      '2026',
      '2027',
    ]);
    fireEvent.click(screen.getByRole('button', { name: '회차 접기' }));
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('loads the whole schedule on demand', async () => {
    const all = [sched(1, '2023-09', { due_date: '2023-09-08', business_date: null }), ...window12];
    a.fetchLoanSchedule.mockResolvedValueOnce({ ok: true, data: all });
    view();
    fireEvent.click(screen.getByRole('button', { name: '회차 보기' }));
    fireEvent.click(screen.getByRole('button', { name: '전체 360회 보기' }));
    await flush();
    expect(a.fetchLoanSchedule).toHaveBeenCalledWith(1);
    expect(screen.getByRole('table').querySelectorAll('tbody tr:not(.ln-year)')).toHaveLength(6);
    expect(screen.queryByRole('button', { name: /전체/ })).toBeNull();
    expect(screen.getByRole('table')).toHaveTextContent('109-08');
  });

  it('opens the full table at this month, with a sticky collapse that returns to the card', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    a.fetchLoanSchedule.mockResolvedValueOnce({ ok: true, data: window12 });
    view();
    fireEvent.click(screen.getByRole('button', { name: '회차 보기' }));
    fireEvent.click(screen.getByRole('button', { name: '전체 360회 보기' }));
    await flush();
    // 이번 회차 줄로 내려간다
    expect(scroll.mock.contexts.at(-1)).toHaveClass('is-now');
    const note = document.querySelector('.ln-note')!;
    expect(note).toHaveClass('is-sticky');
    scroll.mockClear();
    fireEvent.click(within(note as HTMLElement).getByRole('button', { name: '회차 접기' }));
    expect(screen.queryByRole('table')).toBeNull();
    expect(scroll.mock.contexts[0]).toBe(document.getElementById('loan-1'));
  });

  it('reports a failed full load', async () => {
    a.fetchLoanSchedule.mockResolvedValueOnce({ ok: false, error: '잘못된 대출입니다' });
    view();
    fireEvent.click(screen.getByRole('button', { name: '회차 보기' }));
    fireEvent.click(screen.getByRole('button', { name: '전체 360회 보기' }));
    await flush();
    expect(screen.getByRole('status')).toHaveTextContent('잘못된 대출입니다');
    expect(screen.getByRole('button', { name: '전체 360회 보기' })).toBeEnabled();
  });

  it('omits the legend and the full-view button when not needed', () => {
    view(props({ loans: [loan({ count: 2, rows: [sched(1, '2026-11'), sched(2, '2026-12')] })] }));
    fireEvent.click(screen.getByRole('button', { name: '회차 보기' }));
    expect(screen.queryByText('* 주말이라 밀린 날')).toBeNull();
    expect(screen.queryByRole('button', { name: /전체/ })).toBeNull();
  });

  it('says so when the window has no rows', () => {
    view(props({ loans: [loan({ rows: [] })] }));
    fireEvent.click(screen.getByRole('button', { name: '회차 보기' }));
    expect(screen.getByText('이 달 주변 회차가 없습니다')).toBeInTheDocument();
  });

  it('edits a flat loan in a sheet', async () => {
    view();
    const card = document.getElementById('loan-3')!;
    expect(card).toHaveTextContent('만기일시상환 · 매월 이자만');
    expect(card).toHaveTextContent('매월 이자9만');
    expect(card).toHaveTextContent('남은 원금2,500만');
    fireEvent.click(within(card).getByRole('button'));
    const d = within(screen.getByRole('dialog'));
    expect(d.getByLabelText('남은 원금 (만원)')).toHaveValue('2500');
    expect(d.getByLabelText('매월 이자 (만원)')).toHaveValue('9');
    fireEvent.change(d.getByLabelText('남은 원금 (만원)'), { target: { value: '2000' } });
    fireEvent.change(d.getByLabelText('매월 이자 (만원)'), { target: { value: '7.2' } });
    fireEvent.click(d.getByRole('button', { name: '저장' }));
    await flush();
    expect(a.saveFlatLoan).toHaveBeenCalledWith({ id: 3, balance: 20_000_000, monthly: 72_000 });
    expect(screen.getByRole('status')).toHaveTextContent('저장했습니다');
  });

  it('refuses empty or non-numeric fields instead of saving 0, and cancel closes', async () => {
    view(props({ loans: [flat({ note: null, thisMonth: null, balance: null })] }));
    const card = document.getElementById('loan-3')!;
    expect(card).toHaveTextContent('만기일시 · 매월 이자만');
    fireEvent.click(within(card).getByRole('button'));
    const d = within(screen.getByRole('dialog'));
    expect(d.getByLabelText('남은 원금 (만원)')).toHaveValue('');
    fireEvent.click(d.getByRole('button', { name: '저장' }));
    await flush();
    expect(d.getByRole('alert')).toHaveTextContent('남은 원금을 넣어주세요');
    fireEvent.change(d.getByLabelText('남은 원금 (만원)'), { target: { value: '2,000' } });
    fireEvent.change(d.getByLabelText('매월 이자 (만원)'), { target: { value: '많이' } });
    fireEvent.click(d.getByRole('button', { name: '저장' }));
    await flush();
    expect(d.getByRole('alert')).toHaveTextContent('매월 이자를 넣어주세요');
    expect(a.saveFlatLoan).not.toHaveBeenCalled();
    fireEvent.click(d.getByRole('button', { name: '취소' }));
    expect(a.saveFlatLoan).not.toHaveBeenCalled();
  });

  it('sends an untouched field at its exact won value (no 100원 rounding)', async () => {
    view(props({ loans: [flat({ thisMonth: 123_456, balance: 25_004_321 })] }));
    fireEvent.click(within(document.getElementById('loan-3')!).getByRole('button'));
    const d = within(screen.getByRole('dialog'));
    expect(d.getByLabelText('매월 이자 (만원)')).toHaveValue('12.35');
    fireEvent.change(d.getByLabelText('남은 원금 (만원)'), { target: { value: '2000' } });
    fireEvent.click(d.getByRole('button', { name: '저장' }));
    await flush();
    expect(a.saveFlatLoan).toHaveBeenCalledWith({ id: 3, balance: 20_000_000, monthly: 123_456 });
  });

  it('shows a server error in the sheet', async () => {
    a.saveFlatLoan.mockResolvedValueOnce({ ok: false, error: '원금을 넣어주세요' });
    view();
    fireEvent.click(within(document.getElementById('loan-3')!).getByRole('button'));
    const d = within(screen.getByRole('dialog'));
    fireEvent.click(d.getByRole('button', { name: '저장' }));
    await flush();
    expect(a.saveFlatLoan).toHaveBeenCalledWith({ id: 3, balance: 25_000_000, monthly: 90_000 });
    expect(d.getByRole('alert')).toHaveTextContent('원금을 넣어주세요');
  });

  it('expands ?loan= , scrolls to it and clears the param', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    window.history.replaceState(null, '', '/wallet/loans?m=2026-11&loan=1');
    view(props({ focusLoanId: 1 }));
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(scroll).toHaveBeenCalled();
    expect(window.location.search).toBe('?m=2026-11');
  });

  it('does not expand a flat loan from ?loan=', () => {
    window.history.replaceState(null, '', '/wallet/loans?loan=3');
    view(props({ focusLoanId: 3 }));
    expect(screen.queryByRole('table')).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('says there are no loans', () => {
    view(props({ loans: [], total: 0 }));
    expect(screen.getByText('대출이 없습니다')).toBeInTheDocument();
  });
});

describe('paidCount', () => {
  it('counts installments up to the month', () => {
    expect(paidCount(loan(), '2026-11')).toBe(38);
    // 창에 그 달 이하 회차가 없으면 끝났는지(전부) 시작 전인지(0)
    expect(paidCount(loan({ rows: [] }), '2060-01')).toBe(360);
    expect(paidCount(loan({ rows: [] }), '2020-01')).toBe(0);
    expect(paidCount(loan({ rows: [], endYm: null }), '2060-01')).toBe(0);
  });
});
