import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
  pathname: '/wallet/log',
}));
const entry = vi.hoisted(() => ({
  openNew: vi.fn(),
  openEdit: vi.fn(),
  reportBudget: vi.fn(),
  useReportBudget: vi.fn(),
  useReportDate: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push, back: nav.back }),
  usePathname: () => nav.pathname,
}));
vi.mock('@/components/EntryHost', () => ({
  useEntry: () => ({
    openNew: entry.openNew,
    openEdit: entry.openEdit,
    reportBudget: entry.reportBudget,
  }),
  useReportBudget: entry.useReportBudget,
  useReportDate: entry.useReportDate,
}));

import { LogScreen, SEARCH_DEBOUNCE_MS, type LogData } from '@/components/wallet/LogScreen';
import type { EntryRow } from '@/lib/types';

const row = (
  id: number,
  ymd: string,
  amount: number,
  memo: string | null,
  cat: [number, string, number] = [10, '식비', 0],
): EntryRow => ({
  id,
  amount,
  occurred_on: ymd,
  memo,
  category_id: cat[0],
  category_name: cat[1],
  category_hue: cat[2],
  method_id: 1,
  method_name: '체크',
});

const CAFE: [number, string, number] = [11, '카페·간식', 1];

const entries = [
  row(5, '2026-11-26', 3000, '라떼', CAFE),
  row(4, '2026-11-24', 25000, '점심'),
  row(3, '2026-11-24', 5000, null, CAFE),
  row(2, '2026-11-10', 90000, '저녁'),
  row(1, '2026-11-02', 1000, '껌', CAFE),
];

const props = (over: Partial<LogData> = {}): LogData => ({
  ym: '2026-11',
  todayYmd: '2026-11-28',
  budget: 600_000,
  spent: 124_000,
  entries,
  chips: [
    { id: 10, name: '식비', hue: 0, total: 115_000, count: 2 },
    { id: 11, name: '카페·간식', hue: 1, total: 9_000, count: 3 },
  ],
  plansByDay: { 24: [{ name: '인터넷', method: '신용', amount: 44_000 }], 25: [] },
  q: '',
  results: null,
  ...over,
});

const heads = () => [...document.querySelectorAll('.log-dayhead h2')].map((h) => h.textContent);

beforeEach(() => {
  nav.replace.mockClear();
  nav.push.mockClear();
  nav.back.mockClear();
  entry.openNew.mockClear();
  entry.openEdit.mockClear();
  entry.useReportBudget.mockClear();
  entry.useReportDate.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('LogScreen month view', () => {
  it('summarises in one line and reports the budget left', () => {
    render(<LogScreen {...props()} />);
    expect(document.querySelector('.log-strip')).toHaveTextContent('12.4만 씀 · 47.6만 남음');
    expect(entry.useReportBudget).toHaveBeenCalledWith('2026-11', 476_000);
  });

  it('says how much over when spending passes the budget', () => {
    render(<LogScreen {...props({ spent: 632_000 })} />);
    const strip = document.querySelector('.log-strip')!;
    expect(strip).toHaveTextContent('63.2만 씀 · 3.2만 넘음');
    expect(strip.querySelector('.neg')).toHaveTextContent('3.2만 넘음');
  });

  it('shows only the spent amount without a budget', () => {
    render(<LogScreen {...props({ budget: 0 })} />);
    expect(document.querySelector('.log-strip')).toHaveTextContent(/^12.4만 씀$/);
  });

  it('lists every day with records newest first, plus the selected day (today)', () => {
    render(<LogScreen {...props()} />);
    expect(heads()).toEqual([
      '28일 (토)',
      '26일 (목) · 1건',
      '24일 (화) · 2건 · 30,000',
      '10일 (화) · 1건',
      '2일 (월) · 1건',
    ]);
    // 고른 날에만 + 기록, 빈 날이면 한 줄
    const today = document.getElementById('log-d-28')!;
    expect(within(today).getByText('기록이 없습니다')).toBeInTheDocument();
    fireEvent.click(within(today).getByRole('button', { name: '+ 기록' }));
    expect(entry.openNew).toHaveBeenCalledWith('2026-11-28');
    expect(screen.getAllByRole('button', { name: '+ 기록' })).toHaveLength(1);
  });

  it('puts planned payments as dim rows under days that are drawn', () => {
    render(<LogScreen {...props()} />);
    const d24 = document.getElementById('log-d-24')!;
    const plan = d24.querySelector('.log-plan')!;
    expect(plan).toHaveClass('is-dim');
    expect(plan).toHaveTextContent('계획인터넷신용4.4만');
    // 25일은 기록이 없어 머리가 없다
    expect(document.getElementById('log-d-25')).toBeNull();
  });

  it('folds several planned payments on one day into one row that expands', () => {
    render(
      <LogScreen
        {...props({
          plansByDay: {
            24: [
              { name: '가족여행', method: '현금', amount: 200_000 },
              { name: '청약', method: null, amount: 20_000 },
            ],
          },
        })}
      />,
    );
    const d24 = document.getElementById('log-d-24')!;
    const folded = within(d24).getByRole('button', { name: '계획 2건 펼치기' });
    expect(folded).toHaveTextContent('2건가족여행, 청약22만');
    fireEvent.click(folded);
    expect(d24.querySelectorAll('.log-plan')).toHaveLength(2);
    expect(d24).toHaveTextContent('청약');
  });

  it('opens the entry sheet for a row', () => {
    render(<LogScreen {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /저녁/ }));
    expect(entry.openEdit).toHaveBeenCalledWith(entries[3]);
  });

  it('selects a day from the grid and scrolls to its header', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<LogScreen {...props()} />);
    expect(entry.useReportDate).toHaveBeenLastCalledWith('2026-11-28');
    fireEvent.click(screen.getByRole('button', { name: /^11월 10일 화요일/ }));
    expect(scroll).toHaveBeenCalledTimes(1);
    // 네비의 [+]도 고른 날로 연다
    expect(entry.useReportDate).toHaveBeenLastCalledWith('2026-11-10');
    const d10 = document.getElementById('log-d-10')!;
    expect(within(d10).getByRole('button', { name: '+ 기록' })).toBeInTheDocument();
    // 같은 날을 다시 눌러도 내려간다
    fireEvent.click(screen.getByRole('button', { name: /^11월 10일 화요일/ }));
    expect(scroll).toHaveBeenCalledTimes(2);
    // 기록 없는 날을 고르면 그 날 머리가 생긴다
    fireEvent.click(screen.getByRole('button', { name: /^11월 25일/ }));
    expect(heads()).toContain('25일 (수)');
    expect(document.getElementById('log-d-28')).toBeNull();
  });

  it('shades days by spending and labels cells for screen readers', () => {
    render(<LogScreen {...props()} />);
    const d10 = screen.getByRole('button', { name: '11월 10일 화요일, 90,000원 지출' });
    expect(d10).toHaveClass('is-l3');
    expect(d10).toHaveTextContent('109');
    // 30,000 / 90,000 = 1/3 은 첫 단계다
    expect(screen.getByRole('button', { name: /^11월 24일 화요일/ })).toHaveClass('is-l1');
    expect(screen.getByRole('button', { name: /^11월 2일 월요일/ })).toHaveClass('is-l1');
    expect(
      screen.getByRole('button', { name: '11월 24일 화요일, 30,000원 지출, 결제 예정 있음' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^11월 3일 화요일$/ })).not.toHaveClass('is-l1');
  });

  it('uses the middle shade between a third and two thirds of the top day', () => {
    render(
      <LogScreen
        {...props({
          entries: [row(2, '2026-11-10', 90000, 'a'), row(1, '2026-11-05', 50000, 'b')],
        })}
      />,
    );
    expect(screen.getByRole('button', { name: /^11월 5일 목요일/ })).toHaveClass('is-l2');
  });

  it('filters by a category chip, and the chip toggles back to all', () => {
    render(<LogScreen {...props()} />);
    const cafe = screen.getByRole('button', { name: '카페 0.9' });
    fireEvent.click(cafe);
    expect(cafe).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelector('.log-strip')).toHaveTextContent('카페 0.9만 · 3건');
    expect(heads()).toEqual(['28일 (토)', '26일 (목) · 1건', '24일 (화) · 1건', '2일 (월) · 1건']);
    // 계획 줄과 결제 예정 점은 카테고리가 없어 숨긴다
    expect(document.querySelector('.log-plan')).toBeNull();
    expect(document.querySelector('.log-cell-plan')).toBeNull();
    fireEvent.click(cafe);
    expect(screen.getByRole('button', { name: '전체 12.4' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: '식비 11.5' }));
    fireEvent.click(screen.getByRole('button', { name: '전체 12.4' }));
    expect(document.querySelector('.log-strip')).toHaveTextContent('12.4만 씀');
  });

  it('hides chips when there is only one category', () => {
    render(<LogScreen {...props({ chips: [props().chips[0]] })} />);
    expect(screen.queryByRole('group', { name: '카테고리' })).toBeNull();
  });

  it('swipes to the next month', () => {
    render(<LogScreen {...props()} />);
    const grid = document.querySelector('.ui-month')!;
    fireEvent.touchStart(grid, { touches: [{ clientX: 200, clientY: 10 }] });
    fireEvent.touchEnd(grid, { changedTouches: [{ clientX: 100, clientY: 12 }] });
    // 달 바꾸기는 기록을 쌓지 않는다
    expect(nav.replace).toHaveBeenCalledWith('/wallet/log?m=2026-12');
  });

  it('starts with no selected day in another month and resets on month change', () => {
    const { rerender } = render(
      <LogScreen {...props({ ym: '2026-10', entries: [], chips: [] })} />,
    );
    expect(screen.getByText('10월 기록이 없습니다')).toBeInTheDocument();
    expect(entry.useReportDate).toHaveBeenLastCalledWith(null);
    rerender(<LogScreen {...props()} />);
    expect(heads()[0]).toBe('28일 (토)');
    fireEvent.click(screen.getByRole('button', { name: '카페 0.9' }));
    rerender(<LogScreen {...props({ ym: '2026-10' })} />);
    expect(document.querySelector('.log-strip')).toHaveTextContent('12.4만 씀');
  });

  it('drops a filter whose category vanished', () => {
    const { rerender } = render(<LogScreen {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: '카페 0.9' }));
    rerender(<LogScreen {...props({ chips: [props().chips[0]] })} />);
    expect(document.querySelector('.log-strip')).toHaveTextContent('12.4만 씀');
  });
});

describe('LogScreen search', () => {
  it('enters search mode on focus and collapses the month view', () => {
    render(<LogScreen {...props()} />);
    fireEvent.focus(screen.getByRole('searchbox', { name: '기록 검색' }));
    expect(document.querySelector('.log-grid')).toBeNull();
    expect(screen.getByRole('button', { name: '취소' })).toBeInTheDocument();
    fireEvent.blur(screen.getByRole('searchbox'));
    expect(document.querySelector('.log-grid')).not.toBeNull();
  });

  it('asks the server 300ms after typing stops: one history entry, then replace', () => {
    vi.useFakeTimers();
    render(<LogScreen {...props()} />);
    const box = screen.getByRole('searchbox');
    fireEvent.change(box, { target: { value: '쿠' } });
    act(() => vi.advanceTimersByTime(100));
    fireEvent.change(box, { target: { value: '쿠팡 ' } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1));
    expect(nav.push).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    // 검색에 들어갈 때 하나 쌓는다 - 뒤로 가기 = 검색 닫기
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(nav.push).toHaveBeenCalledWith(`/wallet/log?q=${encodeURIComponent('쿠팡')}`, {
      scroll: false,
    });
    // 그 뒤 치는 글자는 바꿔치기한다
    fireEvent.change(box, { target: { value: '쿠팡 참치' } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(nav.replace).toHaveBeenCalledWith(`/wallet/log?q=${encodeURIComponent('쿠팡 참치')}`, {
      scroll: false,
    });
    // 칸을 비우면 쌓은 것을 걷는다
    fireEvent.change(box, { target: { value: '' } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(nav.back).toHaveBeenCalledTimes(1);
  });

  it('cancel after entering search goes back instead of stacking history', () => {
    vi.useFakeTimers();
    render(<LogScreen {...props()} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '쿠팡' } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(nav.back).toHaveBeenCalledTimes(1);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('back that clears q closes search and shows the month again', () => {
    const { rerender } = render(<LogScreen {...props({ q: '쿠팡', results: [] })} />);
    fireEvent.focus(screen.getByRole('searchbox'));
    rerender(<LogScreen {...props()} />);
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(document.querySelector('.log-grid')).not.toBeNull();
  });

  it('groups results by month with a date in front, and opens one', () => {
    const results = [
      row(9, '2026-11-18', 13650, '쿠팡'),
      row(8, '2026-09-14', 5000, '쿠팡 휴지', CAFE),
      { ...row(7, '2026-09-02', 3700, null), method_name: null },
    ];
    render(<LogScreen {...props({ q: '쿠팡', results })} />);
    expect(screen.getByRole('searchbox')).toHaveValue('쿠팡');
    const heads = [...document.querySelectorAll('.log-results .log-dayhead')].map(
      (h) => h.textContent,
    );
    expect(heads).toEqual(['2026년 11월 · 1건 · 1.4만', '2026년 9월 · 2건 · 0.9만']);
    expect(screen.getByRole('button', { name: /9\/14.*쿠팡 휴지/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^9\/2/ })).toHaveTextContent('식비');
    fireEvent.click(screen.getByRole('button', { name: /11\/18/ }));
    expect(entry.openEdit).toHaveBeenCalledWith(results[0]);
  });

  it('says nothing was found', () => {
    render(<LogScreen {...props({ q: '없는것', results: [] })} />);
    expect(screen.getByText("'없는것' 기록이 없습니다")).toBeInTheDocument();
  });

  it('cancel clears the query and leaves search mode', () => {
    render(<LogScreen {...props({ q: '쿠팡', results: [] })} />);
    fireEvent.mouseDown(screen.getByRole('button', { name: '취소' }));
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(nav.replace).toHaveBeenCalledWith('/wallet/log', { scroll: false });
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });

  it('cancel without a sent query does not navigate', () => {
    render(<LogScreen {...props()} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '쿠' } });
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(nav.replace).not.toHaveBeenCalled();
    expect(document.querySelector('.log-grid')).not.toBeNull();
  });

  it('follows a query that changes from outside (back button)', () => {
    const { rerender } = render(<LogScreen {...props({ q: '쿠팡', results: [] })} />);
    rerender(<LogScreen {...props({ q: '다이소', results: [] })} />);
    expect(screen.getByRole('searchbox')).toHaveValue('다이소');
  });

  it('keeps extra typing when its own earlier query comes back', () => {
    vi.useFakeTimers();
    const { rerender } = render(<LogScreen {...props()} />);
    const box = screen.getByRole('searchbox');
    fireEvent.change(box, { target: { value: '쿠' } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    fireEvent.change(box, { target: { value: '쿠팡' } });
    rerender(<LogScreen {...props({ q: '쿠', results: [] })} />);
    expect(box).toHaveValue('쿠팡');
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });
});
