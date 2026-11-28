import { describe, expect, it, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { Card } from '@/components/ui/Card';
import { Section } from '@/components/ui/Section';
import { Chip } from '@/components/ui/Chip';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton, ScreenSkeleton } from '@/components/ui/Skeleton';
import { IconButton } from '@/components/ui/IconButton';
import { Button } from '@/components/ui/Button';
import { AmountText } from '@/components/ui/AmountText';
import { HeroStat } from '@/components/ui/HeroStat';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { StackBar } from '@/components/ui/StackBar';
import { CategoryBadge, faceOf, hueClass } from '@/components/ui/CategoryBadge';
import { ListRow } from '@/components/ui/ListRow';
import { EntryRow } from '@/components/ui/EntryRow';
import { InlineConfirmButton, CONFIRM_MS } from '@/components/ui/InlineConfirmButton';
import { MonthField, SelectField, TextField } from '@/components/ui/Fields';
import { Switch } from '@/components/ui/Switch';
import { Keypad, LONG_PRESS_MS } from '@/components/ui/Keypad';
import { FilterChips } from '@/components/ui/FilterChips';
import { MonthGrid } from '@/components/ui/MonthGrid';
import { SyncStatus, ago } from '@/components/ui/SyncStatus';
import { Chevron } from '@/components/ui/icons';
import { useFreshIds } from '@/components/ui/useFreshIds';
import type { EntryRow as Entry } from '@/lib/types';

afterEach(() => {
  vi.useRealTimers();
});

describe('Card / Section / Chip', () => {
  it('renders a padded card and a flush card', () => {
    const { container } = render(
      <>
        <Card data-testid="a">a</Card>
        <Card flush className="x">
          b
        </Card>
      </>,
    );
    expect(screen.getByTestId('a')).toHaveClass('ui-card');
    expect(container.querySelector('.ui-card.is-flush.x')).toHaveTextContent('b');
  });

  it('shows an aside, or the action instead of it', () => {
    const { rerender } = render(
      <Section title="결제 예정" aside="7일 안">
        <p>body</p>
      </Section>,
    );
    expect(screen.getByRole('heading', { name: '결제 예정' })).toBeInTheDocument();
    expect(screen.getByText('7일 안')).toBeInTheDocument();
    rerender(<Section title="최근" aside="x" action={<a href="/w">전체</a>} className="s" />);
    expect(screen.queryByText('x')).toBeNull();
    expect(screen.getByRole('link', { name: '전체' })).toBeInTheDocument();
  });

  it('renders chips with a tone', () => {
    render(
      <>
        <Chip>기본</Chip>
        <Chip tone="accent" className="k">
          적립
        </Chip>
      </>,
    );
    expect(screen.getByText('기본')).toHaveClass('ui-chip', 'is-neutral');
    expect(screen.getByText('적립')).toHaveClass('is-accent', 'k');
  });
});

describe('EmptyState / Skeleton', () => {
  it('shows one line, with an optional link or button', async () => {
    const onClick = vi.fn();
    const { rerender } = render(<EmptyState text="기록이 없습니다" />);
    expect(screen.getByText('기록이 없습니다')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    rerender(
      <EmptyState text="없음" action={{ label: '캘린더 연결', href: '/schedule/settings' }} />,
    );
    expect(screen.getByRole('link', { name: '캘린더 연결' })).toHaveAttribute(
      'href',
      '/schedule/settings',
    );
    rerender(<EmptyState text="없음" action={{ label: '다시', onClick }} />);
    await userEvent.click(screen.getByRole('button', { name: '다시' }));
    expect(onClick).toHaveBeenCalled();
  });

  it('draws skeleton blocks in screen shapes', () => {
    const { container, rerender } = render(<Skeleton h={10} w={20} r={4} className="z" />);
    const el = container.querySelector('.ui-skel.z') as HTMLElement;
    expect(el.style.height).toBe('10px');
    expect(el).toHaveAttribute('aria-hidden', 'true');
    rerender(<ScreenSkeleton />);
    expect(screen.getByLabelText('불러오는 중')).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelectorAll('.ui-skel-row')).toHaveLength(3);
    rerender(<ScreenSkeleton grid rows={1} />);
    expect(container.querySelector('.ui-skel-grid')?.children).toHaveLength(35);
    rerender(<ScreenSkeleton hero={0} rows={2} />);
    expect(container.querySelectorAll('.ui-card')).toHaveLength(1);
  });
});

describe('Button / IconButton', () => {
  it('requires a label on icon buttons and can spin', () => {
    render(<IconButton label="지금 가져오기" icon={<path d="M0 0" />} spin />);
    expect(screen.getByRole('button', { name: '지금 가져오기' })).toHaveClass(
      'ui-iconbtn',
      'is-spin',
    );
  });

  it('disables itself and swaps the label while busy', () => {
    const { rerender } = render(
      <Button variant="secondary" size="sm" block className="q">
        저장
      </Button>,
    );
    const b = screen.getByRole('button', { name: '저장' });
    expect(b).toHaveClass('ui-btn', 'is-secondary', 'is-sm', 'is-block', 'q');
    expect(b).toHaveAttribute('type', 'button');
    rerender(
      <Button busy busyLabel="저장 중">
        저장
      </Button>,
    );
    expect(screen.getByRole('button', { name: '저장 중' })).toBeDisabled();
    expect(screen.getByRole('button')).toHaveAttribute('aria-busy', 'true');
  });
});

describe('AmountText', () => {
  it('formats won with commas and the 원 suffix', () => {
    const { container } = render(<AmountText value={8500} />);
    expect(container.textContent).toBe('8,500원');
    expect(container.firstChild).toHaveClass('num', 'ui-amount');
  });

  it('puts − on spending rows regardless of the value sign', () => {
    const { container } = render(<AmountText value={8500} sign="minus" suffix={false} negColor />);
    expect(container.textContent).toBe('−8,500');
    expect(container.firstChild).toHaveClass('neg');
  });

  it('shows − only for negatives in auto mode and none for zero minus', () => {
    const { container, rerender } = render(
      <AmountText value={-32000} unit="man" digits={1} size="hero" />,
    );
    expect(container.textContent).toBe('−3.2만');
    expect(container.firstChild).toHaveClass('is-hero');
    expect(container.firstChild).not.toHaveClass('neg');
    rerender(<AmountText value={0} sign="minus" />);
    expect(container.textContent).toBe('0원');
    rerender(<AmountText value={-5000} sign="none" />);
    expect(container.textContent).toBe('5,000원');
  });

  it('keeps two man decimals by default and can drop the unit', () => {
    const { container, rerender } = render(<AmountText value={714200} unit="man" />);
    expect(container.textContent).toBe('71.42만');
    rerender(<AmountText value={714200} unit="man" suffix={false} />);
    expect(container.textContent).toBe('71.42');
  });

  // 500원 안쪽으로 넘으면 반올림해서 0이 된다. `−0만`은 무슨 뜻인지 알 수 없다
  it('drops the sign when the shown amount rounds to zero', () => {
    const { container, rerender } = render(
      <AmountText value={-300} unit="man" digits={1} negColor />,
    );
    expect(container.textContent).toBe('0만');
    expect(container.firstChild).not.toHaveClass('neg');
    rerender(<AmountText value={-3000} unit="eok" />);
    expect(container.textContent).toBe('0만');
    rerender(<AmountText value={0} sign="minus" unit="man" />);
    expect(container.textContent).toBe('0만');
  });

  it('writes big amounts as 억 만', () => {
    const { container } = render(<AmountText value={324_800_000} unit="eok" />);
    expect(container.textContent).toBe('3억 2,480만');
  });
});

describe('HeroStat / ProgressBar / StackBar', () => {
  it('colors only the number when negative', () => {
    const { container } = render(
      <HeroStat label="잔액" value="−8.2만" tone="neg" sub="수입 400" />,
    );
    expect(container.querySelector('.ui-hero-value')).toHaveClass('neg');
    expect(screen.getByText('수입 400')).toBeInTheDocument();
  });

  it('omits the sub line when absent', () => {
    const { container } = render(
      <HeroStat label="남은" value="1">
        <i data-testid="c" />
      </HeroStat>,
    );
    expect(container.querySelector('.ui-hero-sub')).toBeNull();
    expect(screen.getByTestId('c')).toBeInTheDocument();
  });

  it('fills a progress bar, turns red over the max and places a marker', () => {
    const { container, rerender } = render(<ProgressBar value={30} max={60} label="생활비" />);
    const bar = screen.getByRole('progressbar', { name: '생활비' });
    expect(bar).toHaveAttribute('aria-valuenow', '30');
    expect((container.querySelector('.ui-progress i') as HTMLElement).style.width).toBe('50%');
    rerender(<ProgressBar value={90} max={60} marker={30} height={10} tone="accent" />);
    const fill = container.querySelector('.ui-progress i') as HTMLElement;
    expect(fill.style.width).toBe('100%');
    expect(fill).toHaveClass('is-neg');
    expect((container.querySelector('.ui-progress-mark') as HTMLElement).style.left).toBe('50%');
    rerender(<ProgressBar value={5} max={0} />);
    expect((container.querySelector('.ui-progress i') as HTMLElement).style.width).toBe('0%');
  });

  it('stacks parts against max(sum, marker)', () => {
    const { container, rerender } = render(
      <StackBar
        label="구성"
        marker={400}
        parts={[
          { value: 100, color: 'red' },
          { value: 0, color: 'blue' },
          { value: 100, color: 'green', label: 'g' },
        ]}
      />,
    );
    const parts = container.querySelectorAll('.ui-stack i');
    expect(parts).toHaveLength(2);
    expect((parts[0] as HTMLElement).style.width).toBe('25%');
    expect((container.querySelector('.ui-stack-mark') as HTMLElement).style.left).toBe('100%');
    rerender(
      <StackBar
        parts={[
          { value: 300, color: 'red' },
          { value: 300, color: 'x' },
        ]}
        marker={400}
      />,
    );
    expect((container.querySelector('.ui-stack-mark') as HTMLElement).style.left).toBe(
      `${(400 / 600) * 100}%`,
    );
    rerender(<StackBar parts={[]} />);
    expect(container.querySelectorAll('.ui-stack i')).toHaveLength(0);
  });
});

describe('CategoryBadge', () => {
  it('uses the stored hue and falls back to gray', () => {
    expect(hueClass(3)).toBe('c3');
    expect(hueClass(9)).toBe('c6');
    expect(hueClass(undefined)).toBe('c6');
    expect(faceOf('카페·간식')).toBe('카');
    expect(faceOf('')).toBe('');
  });

  it('renders the first letter and the selected state', () => {
    const { container } = render(
      <CategoryBadge hue={1} name="식비" size={40} selected className="m" />,
    );
    const b = container.firstChild as HTMLElement;
    expect(b).toHaveTextContent('식');
    expect(b).toHaveClass('ui-badge', 'c1', 'is-40', 'is-selected', 'm');
  });
});

describe('ListRow / EntryRow', () => {
  it('is a div without onClick and a button with it', async () => {
    const onClick = vi.fn();
    const { container, rerender } = render(
      <ListRow title="제목" sub="둘째" leading="L" trailing="T" dim flash />,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.firstChild).toHaveClass('ui-row', 'is-dim', 'is-flash');
    rerender(<ListRow title="제목" onClick={onClick} label="열기" className="k" />);
    await userEvent.click(screen.getByRole('button', { name: '열기' }));
    expect(onClick).toHaveBeenCalled();
    expect(container.querySelector('.ui-row-sub')).toBeNull();
  });

  const entry: Entry = {
    id: 1,
    amount: 8500,
    occurred_on: '2026-11-28',
    memo: '점심',
    category_id: 3,
    category_name: '식비',
    method_id: 2,
    method_name: '체크',
    category_hue: 2,
  };

  it('shows memo, category · method and a negative amount', () => {
    render(<EntryRow entry={entry} />);
    expect(screen.getByText('점심')).toBeInTheDocument();
    expect(screen.getByText('식비 · 체크')).toBeInTheDocument();
    expect(screen.getByText('−8,500')).toBeInTheDocument();
    expect(document.querySelector('.ui-badge')).toHaveClass('c2');
  });

  it('falls back to the category name and uses the row hue', async () => {
    const onClick = vi.fn();
    render(
      <EntryRow
        entry={{ ...entry, memo: null, method_name: null, category_hue: 5 }}
        onClick={onClick}
        flash
      />,
    );
    expect(screen.getAllByText('식비')).toHaveLength(2);
    expect(document.querySelector('.ui-badge')).toHaveClass('c5');
    await userEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalled();
  });
});

describe('InlineConfirmButton', () => {
  it('asks once more in place and resets after 3 seconds', () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    render(
      <InlineConfirmButton
        label="해제"
        confirmLabel="정말 해제"
        onConfirm={onConfirm}
        className="x"
      />,
    );
    const b = screen.getByRole('button');
    fireEvent.click(b);
    expect(b).toHaveTextContent('정말 해제');
    expect(b).toHaveClass('is-armed');
    act(() => {
      vi.advanceTimersByTime(CONFIRM_MS);
    });
    expect(b).toHaveTextContent('해제');
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(b);
    fireEvent.click(b);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(b).toHaveTextContent('해제');
  });
});

describe('Fields', () => {
  it('links the label and shows an error', () => {
    render(<TextField label="이름" error="필수입니다" defaultValue="a" />);
    const input = screen.getByLabelText('이름');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('필수입니다')).toBeInTheDocument();
  });

  it('accepts an explicit id and no error', () => {
    render(<TextField label="메모" id="m1" className="c" />);
    expect(screen.getByLabelText('메모')).toHaveAttribute('id', 'm1');
    expect(screen.getByLabelText('메모')).not.toHaveAttribute('aria-invalid');
  });

  it('edits and clears a month', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <MonthField label="종료월" value="2026-03" onChange={onChange} clearable />,
    );
    fireEvent.change(screen.getByLabelText('종료월'), { target: { value: '2026-04' } });
    expect(onChange).toHaveBeenLastCalledWith('2026-04');
    fireEvent.change(screen.getByLabelText('종료월'), { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole('button', { name: '종료월 지우기' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
    rerender(<MonthField label="종료월" value={null} onChange={onChange} clearable />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows 없음 instead of the native placeholder when empty', () => {
    const { container, rerender } = render(
      <MonthField label="종료월" value={null} onChange={() => {}} />,
    );
    expect(container.querySelector('.ui-month-wrap')).toHaveClass('is-empty');
    expect(container.querySelector('.ui-month-ph')).toHaveTextContent('없음');
    rerender(<MonthField label="종료월" value="2026-03" onChange={() => {}} placeholder="선택" />);
    expect(container.querySelector('.ui-month-ph')).toBeNull();
  });

  it('selects typed option values', () => {
    const onChange = vi.fn();
    render(
      <SelectField
        label="결제일"
        value={5}
        onChange={onChange}
        options={[
          { value: 5, label: '5일' },
          { value: 32, label: '말일' },
        ]}
      />,
    );
    fireEvent.change(screen.getByLabelText('결제일'), { target: { value: '32' } });
    expect(onChange).toHaveBeenCalledWith(32);
  });
});

describe('Switch', () => {
  it('is a named switch that toggles', async () => {
    const onChange = vi.fn();
    render(<Switch label="적립 표시" checked={false} onChange={onChange} />);
    const s = screen.getByRole('switch', { name: '적립 표시' });
    expect(s).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(s);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('Keypad', () => {
  it('sends digits and a single delete on tap', async () => {
    const onKey = vi.fn();
    render(<Keypad onKey={onKey} />);
    await userEvent.click(screen.getByRole('button', { name: '7' }));
    await userEvent.click(screen.getByRole('button', { name: '00' }));
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    expect(onKey.mock.calls.map((c) => c[0])).toEqual(['7', '00', 'del']);
  });

  it('clears everything on long press and swallows the following click', () => {
    vi.useFakeTimers();
    const onKey = vi.fn();
    render(<Keypad onKey={onKey} />);
    const del = screen.getByRole('button', { name: '지우기' });
    fireEvent.pointerDown(del);
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS);
    });
    fireEvent.pointerUp(del);
    fireEvent.click(del);
    expect(onKey.mock.calls.map((c) => c[0])).toEqual(['clear']);
    fireEvent.contextMenu(del);
    fireEvent.pointerDown(del);
    fireEvent.pointerLeave(del);
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS);
    });
    fireEvent.click(del);
    expect(onKey.mock.calls.map((c) => c[0])).toEqual(['clear', 'del']);
  });
});

describe('FilterChips', () => {
  const items = [
    { id: 1, label: '가람', color: '#4F7FD9' },
    { id: 2, label: '나래' },
  ];

  it('renders nothing for a single item', () => {
    const { container } = render(
      <FilterChips items={[items[0]]} value={null} onChange={() => {}} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('picks one, toggles back to all, and offers 전체', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <FilterChips items={items} value={null} onChange={onChange} label="사람" />,
    );
    expect(screen.getByRole('button', { name: '전체' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: '가람' }));
    expect(onChange).toHaveBeenLastCalledWith(1);
    rerender(<FilterChips items={items} value={1} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: '가람' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
    await userEvent.click(screen.getByRole('button', { name: '전체' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});

describe('MonthGrid', () => {
  it('marks today, future days, Sundays and the selected day', async () => {
    const onSelect = vi.fn();
    render(
      <MonthGrid
        ym="2026-11"
        today="2026-11-28"
        selected={12}
        onSelect={onSelect}
        renderCell={(d) => (d === 12 ? <span className="vv">4.2</span> : null)}
        cellLabel={(d, base) => (d === 12 ? `${base}, 4만 2천원 지출` : base)}
        cellClass={(d) => (d === 12 ? 'h3' : undefined)}
        footer={<p>legend</p>}
      />,
    );
    const d12 = screen.getByRole('button', { name: '11월 12일 목요일, 4만 2천원 지출' });
    expect(d12).toHaveClass('is-sel', 'h3');
    expect(d12).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '11월 28일 토요일' })).toHaveClass('is-today');
    expect(screen.getByRole('button', { name: '11월 29일 일요일' })).toHaveClass(
      'is-fut',
      'is-sun',
    );
    expect(screen.getByRole('button', { name: '11월 1일 일요일' })).not.toHaveClass('is-fut');
    expect(screen.getAllByRole('button')).toHaveLength(30);
    expect(screen.getByText('legend')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '11월 3일 화요일' }));
    expect(onSelect).toHaveBeenCalledWith(3);
  });

  it('pads the first week and treats a later month as future', () => {
    const { container } = render(<MonthGrid ym="2027-01" today="2026-11-28" />);
    expect(container.querySelectorAll('.ui-day.is-void')).toHaveLength(5); // 2027-01-01은 금요일
    expect(screen.getByRole('button', { name: '1월 1일 금요일' })).toHaveClass('is-fut');
    fireEvent.click(screen.getByRole('button', { name: '1월 2일 토요일' }));
  });

  it('follows the finger up to 24px and swipes to the next or previous month', () => {
    const onSwipe = vi.fn();
    const { container } = render(<MonthGrid ym="2026-11" today="2026-11-28" onSwipe={onSwipe} />);
    const root = container.querySelector('.ui-month') as HTMLElement;
    const grid = container.querySelector('.ui-month-grid') as HTMLElement;
    fireEvent.touchStart(root, { touches: [{ clientX: 200, clientY: 100 }] });
    fireEvent.touchMove(root, { touches: [{ clientX: 100, clientY: 105 }] });
    expect(grid.style.transform).toBe('translateX(-24px)');
    fireEvent.touchEnd(root, { changedTouches: [{ clientX: 100, clientY: 105 }] });
    expect(onSwipe).toHaveBeenLastCalledWith(1);
    expect(grid.style.transform).toBe('');

    fireEvent.touchStart(root, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(root, { changedTouches: [{ clientX: 200, clientY: 100 }] });
    expect(onSwipe).toHaveBeenLastCalledWith(-1);

    // 세로로 더 움직였으면 무시한다
    fireEvent.touchStart(root, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchMove(root, { touches: [{ clientX: 160, clientY: 300 }] });
    expect(grid.style.transform).toBe('');
    fireEvent.touchEnd(root, { changedTouches: [{ clientX: 160, clientY: 300 }] });
    // 짧게 민 것도 무시한다
    fireEvent.touchStart(root, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(root, { changedTouches: [{ clientX: 120, clientY: 100 }] });
    // 시작 없이 끝난 터치
    fireEvent.touchMove(root, { touches: [{ clientX: 160, clientY: 100 }] });
    fireEvent.touchEnd(root, { changedTouches: [{ clientX: 160, clientY: 100 }] });
    expect(onSwipe).toHaveBeenCalledTimes(2);
  });

  it('snaps back when the system cancels the touch', () => {
    const onSwipe = vi.fn();
    const { container } = render(<MonthGrid ym="2026-11" today="2026-11-28" onSwipe={onSwipe} />);
    const root = container.querySelector('.ui-month') as HTMLElement;
    const grid = container.querySelector('.ui-month-grid') as HTMLElement;
    fireEvent.touchStart(root, { touches: [{ clientX: 200, clientY: 100 }] });
    fireEvent.touchMove(root, { touches: [{ clientX: 150, clientY: 100 }] });
    expect(grid.style.transform).toBe('translateX(-24px)');
    fireEvent.touchCancel(root);
    expect(grid.style.transform).toBe('');
    fireEvent.touchEnd(root, { changedTouches: [{ clientX: 50, clientY: 100 }] });
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it('defaults today to KST now', () => {
    render(<MonthGrid ym="2000-01" />);
    expect(screen.getByRole('button', { name: '1월 1일 토요일' })).not.toHaveClass('is-fut');
  });
});

describe('SyncStatus', () => {
  const now = Date.parse('2026-11-28T12:00:00Z');

  it('formats relative times from UTC DATETIME strings', () => {
    expect(ago(null, now)).toBe('아직 안 가져옴');
    expect(ago('2026-11-28 11:59:40', now)).toBe('방금');
    expect(ago('2026-11-28 11:30:00', now)).toBe('30분 전');
    expect(ago('2026-11-28T09:00:00Z', now)).toBe('3시간 전');
    expect(ago('2026-11-26 12:00:00+00:00', now)).toBe('2일 전');
    expect(typeof ago('2026-11-28 11:00:00')).toBe('string');
  });

  it('lists sources and refreshes, spinning while busy', async () => {
    const onRefresh = vi.fn();
    const { rerender } = render(
      <SyncStatus
        now={now}
        onRefresh={onRefresh}
        sources={[
          { owner: '가람', synced_at: '2026-11-28 09:00:00' },
          { owner: '나래', synced_at: '2026-11-27 12:00:00' },
        ]}
      />,
    );
    expect(screen.getByText('가람 3시간 전 · 나래 1일 전')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '지금 가져오기' }));
    expect(onRefresh).toHaveBeenCalled();
    rerender(<SyncStatus now={now} onRefresh={onRefresh} busy sources={[]} />);
    const b = screen.getByRole('button', { name: '지금 가져오기' });
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute('aria-busy', 'true');
    expect(b).toHaveClass('is-spin');
  });
});

describe('useFreshIds', () => {
  function Rows({ ids, scope }: { ids: number[]; scope?: string }) {
    const fresh = useFreshIds(
      ids.map((id) => ({ id, sig: 'x' })),
      scope,
    );
    return <p data-testid="fresh">{[...fresh].join(',')}</p>;
  }

  it('flashes only rows added since the last render', () => {
    const { rerender } = render(<Rows ids={[1, 2]} scope="2026-11" />);
    expect(screen.getByTestId('fresh')).toHaveTextContent('');
    rerender(<Rows ids={[3, 1, 2]} scope="2026-11" />);
    expect(screen.getByTestId('fresh')).toHaveTextContent(/^3$/);
  });

  it('starts over without flashing when the month changes', () => {
    const { rerender } = render(<Rows ids={[1, 2]} scope="2026-11" />);
    rerender(<Rows ids={[7, 8, 9]} scope="2026-10" />);
    expect(screen.getByTestId('fresh')).toHaveTextContent(/^$/);
    rerender(<Rows ids={[10, 7, 8, 9]} scope="2026-10" />);
    expect(screen.getByTestId('fresh')).toHaveTextContent(/^10$/);
  });
});

describe('icons', () => {
  it('rotates the chevron by direction', () => {
    const { container } = render(<Chevron dir="up" />);
    expect(container.querySelector('svg')).toHaveClass('ui-chev', 'is-up');
  });
});
