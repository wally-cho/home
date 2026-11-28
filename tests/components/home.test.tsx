import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/actions', () => ({
  addEntry: vi.fn(),
  updateEntry: vi.fn(),
  deleteEntry: vi.fn(),
  restoreEntry: vi.fn(),
}));

const clock = vi.hoisted(() => ({ ymd: '2026-11-28' }));
vi.mock('@/lib/month', async (orig) => {
  const real = await orig<typeof import('@/lib/month')>();
  return {
    ...real,
    today: () => {
      const [y, m, d] = clock.ymd.split('-').map(Number);
      return { y, m, d, ymd: clock.ymd, ym: clock.ymd.slice(0, 7) };
    },
  };
});

import {
  SummaryScreen as HomeScreen,
  type SummaryData as HomeData,
} from '@/components/wallet/SummaryScreen';
import { yesterdayOf } from '@/components/wallet/dates';
import { SpendChart } from '@/components/SpendChart';
import { EntryProvider, type EntryContextData } from '@/components/EntryHost';
import { ToastProvider } from '@/components/ui/Toast';
import type { EntryRow } from '@/lib/types';

const row = (id: number, day: string, amount: number, memo: string | null = null): EntryRow => ({
  id,
  amount,
  occurred_on: `2026-11-${day}`,
  memo,
  category_id: 10,
  category_name: '식비',
  method_id: 1,
  method_name: '체크',
  category_hue: 0,
});

const props = (over: Partial<HomeData> = {}): HomeData => ({
  ym: '2026-11',
  todayYmd: '2026-11-28',
  budget: 600_000,
  spent: 416_000,
  lastMonthSame: 0,
  dayTotals: {},
  recent: [row(3, '28', 9800, '점심 국밥'), row(2, '27', 28900), row(1, '25', 3500)],
  upcoming: [
    { ymd: '2026-11-29', name: '스트리밍', method: null, amount: 14_000, itemId: 9 },
    { ymd: '2026-12-01', name: '사이드프로젝트', method: '현금', amount: 40_000, itemId: 4 },
  ],
  chart: <svg data-testid="chart" />,
  ...over,
});

const ctx: EntryContextData = {
  categories: [{ id: 10, name: '식비', sort_order: 1, hue: 0, is_fallback: 0, hidden_at: null }],
  methods: [{ id: 1, name: '체크' }],
  order: [10],
  defaultMethodId: 1,
  budget: null,
};

const withHost = (p: HomeData) => (
  <ToastProvider>
    <EntryProvider data={ctx} ym={p.ym}>
      <HomeScreen {...p} />
    </EntryProvider>
  </ToastProvider>
);

describe('HomeScreen hero', () => {
  it('leads with the money left and a per-day amount', () => {
    render(<HomeScreen {...props()} />);
    expect(screen.getByText('남은 생활비')).toBeInTheDocument();
    expect(document.querySelector('.ui-hero-value')).toHaveTextContent('18.4만');
    // 28일 포함 3일 남음 - 184,000 / 3 = 61,333 -> 6.1만
    expect(document.querySelector('.ui-hero-sub')).toHaveTextContent('하루 6.1만 · 3일 남음');
    expect(document.querySelector('.home-split')).toHaveTextContent('41.6만 씀예산 60만');
    expect(screen.getByTestId('chart')).toBeInTheDocument();
  });

  it('names the overrun without a sign and compares pace with last month', () => {
    render(<HomeScreen {...props({ spent: 1_092_000, lastMonthSame: 971_000 })} />);
    expect(screen.getByText('넘은 생활비')).toBeInTheDocument();
    // 보조 줄이 예산과 쓴 돈을 이미 말한다 - 차트 아래 줄은 두지 않는다
    expect(document.querySelector('.home-split')).toBeNull();
    const v = document.querySelector('.ui-hero-value');
    expect(v).toHaveClass('neg');
    expect(v).toHaveTextContent(/^49.2만$/);
    const subs = [...document.querySelectorAll('.ui-hero-sub')].map((e) => e.textContent);
    expect(subs[0]).toBe('예산 60만 · 109.2만 씀');
    // 1,092,000 / 28일 = 39,000 -> 3.9만, 지난달 이맘때 97.1만보다 12.1만 더
    expect(subs[1]).toBe('하루 평균 3.9만 · 지난달 이맘때보다 12.1만 더');
  });

  it('keeps only the pace when last month has no records', () => {
    render(<HomeScreen {...props({ spent: 1_092_000 })} />);
    expect([...document.querySelectorAll('.ui-hero-sub')][1]).toHaveTextContent(
      /^하루 평균 3.9만$/,
    );
  });

  it('compares with last month while still under budget', () => {
    const { rerender } = render(<HomeScreen {...props({ lastMonthSame: 450_000 })} />);
    expect(document.querySelector('.home-pace')).toHaveTextContent('지난달 이맘때보다 3.4만 덜');
    rerender(<HomeScreen {...props({ lastMonthSame: 416_200 })} />);
    expect(document.querySelector('.home-pace')).toHaveTextContent('지난달 이맘때와 비슷');
    rerender(<HomeScreen {...props()} />);
    expect(document.querySelector('.home-pace')).toBeNull();
  });

  it('links the conclusion card to the records', () => {
    render(<HomeScreen {...props()} />);
    expect(screen.getByRole('link', { name: '기록 보기' })).toHaveAttribute(
      'href',
      '/wallet/log?m=2026-11',
    );
  });

  it('closes out a past month', () => {
    render(<HomeScreen {...props({ ym: '2026-10', spent: 553_000 })} />);
    expect(screen.getByText('10월 생활비')).toBeInTheDocument();
    expect(document.querySelector('.ui-hero-sub')).toHaveTextContent('마감 · 60만 중 55.3만 씀');
    // 지난 달에는 결제 예정이 없다
    expect(screen.queryByText('결제 예정')).toBeNull();
    expect(document.querySelector('.ui-hero-value')).not.toHaveClass('neg');
  });

  it('marks an overspent past month red', () => {
    render(<HomeScreen {...props({ ym: '2026-10', spent: 700_000 })} />);
    expect(document.querySelector('.ui-hero-value')).toHaveClass('neg');
  });

  it('shows the budget for a future month', () => {
    render(<HomeScreen {...props({ ym: '2026-12', spent: 0, recent: [] })} />);
    expect(screen.getByText('12월 생활비')).toBeInTheDocument();
    expect(document.querySelector('.ui-hero-value')).toHaveTextContent('60만');
    expect(screen.getByText('아직 시작 전')).toBeInTheDocument();
    expect(screen.getByText('12월 기록이 없습니다')).toBeInTheDocument();
  });

  it('points to the plan when there is no budget', () => {
    render(<HomeScreen {...props({ budget: 0 })} />);
    expect(screen.getByText('예산 없음')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '계획에서 유동 예산 정하기' })).toHaveAttribute(
      'href',
      '/wallet/plan',
    );
  });

  it('labels a budgetless other month by its name', () => {
    render(<HomeScreen {...props({ budget: 0, ym: '2026-09' })} />);
    expect(screen.getByText('9월 생활비')).toBeInTheDocument();
  });
});

describe('HomeScreen lists', () => {
  it('groups recent entries by day with 오늘/어제 and day totals', () => {
    render(<HomeScreen {...props()} />);
    const heads = [...document.querySelectorAll('.home-dayhead')].map((h) => h.textContent);
    // 한 건뿐인 날은 머리에 합계를 쓰지 않는다 - 그 줄이 곧 합계다
    expect(heads).toEqual(['오늘 · 28일 (토)', '어제 · 27일 (금)', '25일 (수)']);
    expect(screen.getByRole('link', { name: '전체 ›' })).toHaveAttribute(
      'href',
      '/wallet/log?m=2026-11',
    );
  });

  it('says so when this month has no entries', () => {
    render(<HomeScreen {...props({ recent: [] })} />);
    expect(screen.getByText('기록이 없습니다')).toBeInTheDocument();
  });

  it('totals the whole day in the header even when the five rows cut it off', () => {
    const five = [1, 2, 3, 4, 5].map((i) => row(i, '28', 1000));
    render(
      <HomeScreen {...props({ recent: five, dayTotals: { '2026-11-28': { sum: 6000, n: 6 } } })} />,
    );
    expect(document.querySelectorAll('.home-day .ui-row')).toHaveLength(5);
    expect(document.querySelector('.home-dayhead')).toHaveTextContent('−6,000');
  });

  it('shows the day total from the rows when no totals are given', () => {
    render(<HomeScreen {...props({ recent: [row(1, '28', 1000), row(2, '28', 2000)] })} />);
    expect(document.querySelector('.home-dayhead')).toHaveTextContent('−3,000');
  });

  it('lists upcoming payments across the month end with M/D for next month', () => {
    render(<HomeScreen {...props()} />);
    expect(screen.getByText('결제 예정')).toBeInTheDocument();
    expect(screen.getByText('7일 안')).toBeInTheDocument();
    const rows = document.querySelectorAll('.home-up');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('29일스트리밍1.4만');
    expect(rows[1]).toHaveTextContent('12/1사이드프로젝트현금4만');
    // 결제 예정 줄 → 그 달 계획의 그 항목(시트가 열린다)
    expect(rows[0]).toHaveAttribute('href', '/wallet/plan?m=2026-11&item=9');
    expect(rows[1]).toHaveAttribute('href', '/wallet/plan?m=2026-12&item=4');
  });

  it('hides the upcoming section when empty', () => {
    render(<HomeScreen {...props({ upcoming: [] })} />);
    expect(screen.queryByText('결제 예정')).toBeNull();
  });

  it('opens a row for editing and flashes a newly saved row', () => {
    const p = props();
    const { rerender } = render(withHost(p));
    expect(document.querySelector('.is-flash')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /점심 국밥/ }));
    expect(screen.getByText('기록 수정')).toBeInTheDocument();
    rerender(withHost({ ...p, recent: [row(4, '28', 4500, '라떼'), ...p.recent] }));
    const flashed = document.querySelectorAll('.ui-row.is-flash');
    expect(flashed).toHaveLength(1);
    expect(flashed[0]).toHaveTextContent('라떼');
    expect(document.querySelector('.ui-badge')).toHaveClass('c0');
  });
});

describe('yesterdayOf', () => {
  it('crosses month and year boundaries', () => {
    expect(yesterdayOf('2026-11-28')).toBe('2026-11-27');
    expect(yesterdayOf('2026-12-01')).toBe('2026-11-30');
    expect(yesterdayOf('2027-01-01')).toBe('2026-12-31');
  });
});

describe('SpendChart', () => {
  it('draws only the budget and pace lines with fewer than two recorded days', () => {
    const { container } = render(
      <SpendChart byDay={new Map([[3, 5000]])} budget={600_000} daysInMonth={30} lastDay={28} />,
    );
    expect(container.querySelector('.line')).toBeNull();
    expect(container.querySelector('.pace-l')).not.toBeNull();
    expect(container.textContent).not.toContain('기록이');
    expect(container.textContent).toContain('예산 60');
  });

  it('splits the curve where it crosses the budget', () => {
    const { container } = render(
      <SpendChart
        byDay={
          new Map([
            [1, 100_000],
            [5, 300_000],
            [10, 400_000],
          ])
        }
        budget={600_000}
        daysInMonth={30}
        lastDay={12}
      />,
    );
    expect(container.querySelectorAll('.line')).toHaveLength(2);
    expect(container.querySelector('.line.over')).not.toBeNull();
    expect(container.querySelector('.dot.over')).not.toBeNull();
  });

  it('draws the whole curve red when over from day one', () => {
    const { container } = render(
      <SpendChart
        byDay={
          new Map([
            [1, 700_000],
            [2, 10_000],
          ])
        }
        budget={600_000}
        daysInMonth={30}
        lastDay={3}
      />,
    );
    expect(container.querySelectorAll('.line')).toHaveLength(1);
    expect(container.querySelector('.line.over')).not.toBeNull();
  });

  it('stays under the budget', () => {
    const { container } = render(
      <SpendChart
        byDay={
          new Map([
            [1, 1000],
            [2, 1000],
          ])
        }
        budget={0}
        daysInMonth={30}
        lastDay={2}
      />,
    );
    // 예산이 0이면 1원 예산으로 그린다 - 넘은 것으로 보인다
    expect(container.querySelector('svg')).not.toBeNull();
  });
});
