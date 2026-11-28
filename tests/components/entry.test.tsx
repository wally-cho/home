import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';

const actions = vi.hoisted(() => ({
  addEntry: vi.fn(),
  updateEntry: vi.fn(),
  deleteEntry: vi.fn(),
  restoreEntry: vi.fn(),
}));
vi.mock('@/lib/actions', () => actions);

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

import { EntrySheet, RECEIPT_MS, shortName, type EntryDraft } from '@/components/EntrySheet';
import {
  EntryProvider,
  useEntry,
  useReportBudget,
  useReportDate,
  type EntryContextData,
} from '@/components/EntryHost';
import { ToastProvider } from '@/components/ui/Toast';
import type { CategoryRow, EntryRow } from '@/lib/types';

const cat = (
  id: number,
  name: string,
  hue: number,
  extra: Partial<CategoryRow> = {},
): CategoryRow => ({
  id,
  name,
  sort_order: id,
  hue,
  is_fallback: 0,
  hidden_at: null,
  ...extra,
});
const categories = [
  cat(10, '식비', 0),
  cat(11, '카페·간식', 1),
  cat(12, '기타', 6, { is_fallback: 1 }),
];
const methods = [
  { id: 1, name: '신한 신용' },
  { id: 2, name: '체크' },
];

const base: EntryDraft = {
  id: null,
  amount: '',
  categoryId: 10,
  methodId: 1,
  occurredOn: '2026-11-28',
  memo: '',
};

function Harness({
  initial,
  budgetLeft = 184_000,
  memos,
}: {
  initial: EntryDraft | null;
  budgetLeft?: number | null;
  memos?: Record<number, string[]>;
}) {
  const [draft, setDraft] = useState<EntryDraft | null>(initial);
  return (
    <ToastProvider>
      <EntrySheet
        draft={draft}
        setDraft={setDraft}
        categories={categories}
        methods={methods}
        budgetLeft={budgetLeft}
        memos={memos}
      />
      <pre data-testid="state">{draft ? JSON.stringify(draft) : 'closed'}</pre>
    </ToastProvider>
  );
}

const state = () => {
  const t = screen.getByTestId('state').textContent ?? '';
  return t === 'closed' ? null : (JSON.parse(t) as EntryDraft);
};
const press = (...keys: string[]) =>
  keys.forEach((k) => fireEvent.click(screen.getByRole('button', { name: k })));

beforeEach(() => {
  Object.values(actions).forEach((f) => f.mockReset());
  actions.addEntry.mockResolvedValue({ ok: true, data: undefined });
  actions.updateEntry.mockResolvedValue({ ok: true, data: undefined });
  actions.deleteEntry.mockResolvedValue({ ok: true, data: undefined });
  actions.restoreEntry.mockResolvedValue({ ok: true, data: undefined });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.className = '';
});

describe('EntrySheet', () => {
  it('lays out date, zero amount, fixed categories and the keypad', () => {
    render(<Harness initial={base} />);
    expect(screen.getByRole('dialog', { name: '11월 28일 (토)' })).toBeInTheDocument();
    expect(screen.getByLabelText('금액 0원')).toHaveFocus();
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('aria-label'))).toEqual(['식비', '카페·간식', '기타']);
    expect(screen.getByRole('radio', { name: '식비' })).toHaveAttribute('aria-checked', 'true');
    // 긴 이름은 앞 토막만 보인다
    expect(screen.getByText('카페')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '이어서 기록' })).toBeDisabled();
    expect(document.querySelector('.entry-hint')).toHaveTextContent('생활비 18.4만 남음');
    expect(screen.queryByText('기록 수정')).toBeNull();
  });

  it('types an amount, strips leading zeros, caps eight digits and deletes', () => {
    render(<Harness initial={base} />);
    press('0', '8', '5', '00');
    expect(state()?.amount).toBe('8500');
    expect(document.querySelector('.entry-hint')).toHaveTextContent(
      '생활비 18.4만 남음 → 17.6만 남음',
    );
    press('9', '9', '9', '9', '9');
    expect(state()?.amount).toBe('85009999');
    press('지우기');
    expect(state()?.amount).toBe('8500999');
  });

  it('keeps every key of a burst that lands before the next render', () => {
    render(<Harness initial={base} />);
    act(() => {
      for (const k of ['4', '5', '00']) screen.getByRole('button', { name: k }).click();
    });
    expect(state()?.amount).toBe('4500');
  });

  it('shows the overrun in red', () => {
    render(<Harness initial={{ ...base, amount: '200000' }} budgetLeft={-10_000} />);
    const hint = document.querySelector('.entry-hint') as HTMLElement;
    expect(hint).toHaveTextContent('생활비 1만 넘음 → 21만 넘음');
    expect(hint.querySelector('.neg')).not.toBeNull();
  });

  it('leaves the hint empty when the budget is unknown', () => {
    render(<Harness initial={{ ...base, amount: '5000' }} budgetLeft={null} />);
    expect(document.querySelector('.entry-hint')).toBeEmptyDOMElement();
  });

  it('saves, closes and toasts', async () => {
    render(<Harness initial={{ ...base, amount: '8500', memo: '점심' }} />);
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(state()).toBeNull());
    expect(actions.addEntry).toHaveBeenCalledWith({
      amount: 8500,
      categoryId: 10,
      methodId: 1,
      occurredOn: '2026-11-28',
      memo: '점심',
    });
    expect(screen.getByRole('status')).toHaveTextContent('저장했습니다');
  });

  it('adds one entry when 저장 or 이어서 기록 is hit twice in the same frame', async () => {
    let finish: (v: unknown) => void = () => {};
    actions.addEntry.mockReturnValueOnce(new Promise((r) => (finish = r)));
    render(<Harness initial={{ ...base, amount: '8500' }} />);
    const save = screen.getByRole('button', { name: '저장' });
    const more = screen.getByRole('button', { name: '이어서 기록' });
    // 한 act 안 = 다시 그리기 전에 들어온 탭들(busy가 아직 false인 프레임)
    act(() => {
      save.click();
      save.click();
      more.click();
    });
    expect(actions.addEntry).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: true, data: { id: 5 } }));
    await waitFor(() => expect(state()).toBeNull());

    // 이어서 기록을 두 번 - 한 건, 끝나면 다시 넣을 수 있다
    actions.addEntry.mockClear();
    actions.addEntry.mockReturnValueOnce(new Promise((r) => (finish = r)));
    const r = render(<Harness initial={{ ...base, amount: '3000' }} />);
    const next = r.getAllByRole('button', { name: '이어서 기록' }).at(-1) as HTMLElement;
    act(() => {
      next.click();
      next.click();
    });
    expect(actions.addEntry).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: true, data: { id: 6 } }));
    expect(await r.findByText('✓ 식비 3,000원')).toBeInTheDocument();
  });

  it('keeps the sheet open on failure with the server message', async () => {
    // 예상된 실패는 던지지 않고 돌려준다(lib/result.ts)
    actions.addEntry.mockResolvedValue({ ok: false, error: '금액이 너무 큽니다' });
    render(<Harness initial={{ ...base, amount: '8500' }} />);
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('금액이 너무 큽니다');
    expect(state()).not.toBeNull();
    // 금액을 고치면 오류 줄이 사라진다
    press('1');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('falls back to a generic message when the error has none', async () => {
    actions.updateEntry.mockRejectedValue(new Error(''));
    render(<Harness initial={{ ...base, id: 3, amount: '8500', origAmount: 8500 }} />);
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('저장하지 못했습니다');
  });

  it('continues with a receipt that can undo the row just added', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    actions.addEntry.mockResolvedValue({ ok: true, data: { id: 77 } });
    render(<Harness initial={{ ...base, amount: '9800', memo: '국밥' }} />);
    fireEvent.click(screen.getByRole('button', { name: '이어서 기록' }));
    const receipt = await screen.findByText('✓ 식비 9,800원');
    expect(receipt).toBeInTheDocument();
    // 금액·메모만 비우고 날짜·카테고리·수단은 그대로
    expect(state()).toMatchObject({
      amount: '',
      memo: '',
      categoryId: 10,
      methodId: 1,
      occurredOn: '2026-11-28',
    });
    // 토스트를 띄우지 않는다
    expect(screen.queryByText('저장했습니다')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(actions.deleteEntry).toHaveBeenCalledWith(77));
    expect(screen.queryByText('✓ 식비 9,800원')).toBeNull();
  });

  it('hides undo when the action returns no id, and the receipt expires', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Harness initial={{ ...base, amount: '3000' }} />);
    fireEvent.click(screen.getByRole('button', { name: '이어서 기록' }));
    await screen.findByText('✓ 식비 3,000원');
    expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull();
    act(() => {
      vi.advanceTimersByTime(RECEIPT_MS);
    });
    expect(screen.queryByText('✓ 식비 3,000원')).toBeNull();
  });

  it('reports a failed receipt undo', async () => {
    actions.addEntry.mockResolvedValue({ ok: true, data: { id: 5 } });
    actions.deleteEntry.mockResolvedValue({ ok: false, error: '지우지 못했습니다' });
    render(<Harness initial={{ ...base, amount: '3000' }} />);
    fireEvent.click(screen.getByRole('button', { name: '이어서 기록' }));
    fireEvent.click(await screen.findByRole('button', { name: '되돌리기' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('지우지 못했습니다');
  });

  it('replaces the amount with the first digit when editing, then appends', () => {
    render(<Harness initial={{ ...base, id: 9, amount: '6500', origAmount: 6500 }} />);
    const amount = document.querySelector('.entry-amount-v') as HTMLElement;
    expect(amount).toHaveClass('is-selected');
    act(() => {
      for (const k of ['7', '0', '00']) screen.getByRole('button', { name: k }).click();
    });
    expect(state()?.amount).toBe('7000');
    expect(amount).not.toHaveClass('is-selected');
  });

  it('keeps the amount and deletes one digit when the first key is ⌫', () => {
    render(<Harness initial={{ ...base, id: 9, amount: '6500', origAmount: 6500 }} />);
    press('지우기');
    expect(state()?.amount).toBe('650');
    press('1');
    expect(state()?.amount).toBe('6501');
  });

  it('says what was saved and offers to fix it right away', async () => {
    actions.addEntry.mockResolvedValue({ ok: true, data: { id: 41 } });
    render(<Harness initial={{ ...base, amount: '6500' }} />);
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(state()).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent('식비 6,500원 저장했습니다');
    fireEvent.click(screen.getByRole('button', { name: '고치기' }));
    expect(state()).toMatchObject({ id: 41, amount: '6500', origAmount: 6500 });
    expect(screen.getByText('기록 수정')).toBeInTheDocument();
  });

  it('says so when undoing a delete fails', async () => {
    actions.deleteEntry.mockResolvedValue({ ok: true, data: undefined });
    actions.restoreEntry.mockResolvedValue({ ok: false, error: '이미 지워진 기록입니다' });
    render(<Harness initial={{ ...base, id: 9, amount: '100' }} />);
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    fireEvent.click(await screen.findByRole('button', { name: '되돌리기' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('이미 지워진 기록입니다'),
    );
  });

  it('edits: updates with the id and deletes with an undo toast', async () => {
    const editing = { ...base, id: 9, amount: '8500', origAmount: 8500, memo: 'x' };
    const { unmount } = render(<Harness initial={editing} />);
    expect(screen.getByText('기록 수정')).toBeInTheDocument();
    // 원래 금액 그대로면 지금 남은 돈만
    expect(document.querySelector('.entry-hint')).toHaveTextContent(/^생활비 18.4만 남음$/);
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() =>
      expect(actions.updateEntry).toHaveBeenCalledWith(
        expect.objectContaining({ id: 9, amount: 8500 }),
      ),
    );
    unmount();

    render(<Harness initial={editing} />);
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(state()).toBeNull());
    expect(actions.deleteEntry).toHaveBeenCalledWith(9);
    expect(screen.getByRole('status')).toHaveTextContent('식비 8,500원을 지웠습니다');
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(actions.restoreEntry).toHaveBeenCalledWith(9);
  });

  it('reports a failed delete and stays open', async () => {
    actions.deleteEntry.mockResolvedValue({ ok: false, error: '권한 없음' });
    render(<Harness initial={{ ...base, id: 9, amount: '100' }} />);
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('권한 없음');
  });

  it('swaps the keypad for the payment methods and back', () => {
    render(<Harness initial={base} />);
    fireEvent.click(screen.getByRole('button', { name: '지급 수단 신한 신용' }));
    expect(screen.queryByRole('button', { name: '1' })).toBeNull();
    const group = screen.getByRole('radiogroup', { name: '지급 수단' });
    expect(group).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: '체크' }));
    expect(state()?.methodId).toBe(2);
    expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument();
    // 다시 누르면 접힌다
    fireEvent.click(screen.getByRole('button', { name: '지급 수단 체크' }));
    fireEvent.click(screen.getByRole('button', { name: '지급 수단 체크' }));
    expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument();
  });

  it('shows 수단 when none is set', () => {
    render(<Harness initial={{ ...base, methodId: null }} />);
    expect(screen.getByRole('button', { name: '지급 수단 없음' })).toHaveTextContent('수단');
  });

  it('folds the keypad while typing a memo', () => {
    render(<Harness initial={base} />);
    const memo = screen.getByLabelText('메모');
    fireEvent.focus(memo);
    expect(screen.queryByRole('button', { name: '1' })).toBeNull();
    fireEvent.change(memo, { target: { value: '점심' } });
    expect(state()?.memo).toBe('점심');
    fireEvent.blur(memo);
    expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument();
  });

  it('suggests frequent memos for the chosen category while typing', () => {
    render(<Harness initial={base} memos={{ 10: ['점심', '점심 국밥', '저녁'], 11: ['라떼'] }} />);
    const memo = screen.getByLabelText('메모');
    fireEvent.focus(memo);
    const group = screen.getByRole('group', { name: '자주 쓴 메모' });
    expect(group).toHaveTextContent('점심점심 국밥저녁');
    fireEvent.change(memo, { target: { value: '점' } });
    expect(screen.getByRole('group', { name: '자주 쓴 메모' })).toHaveTextContent(
      /^점심점심 국밥$/,
    );
    const chip = screen.getByRole('button', { name: '점심 국밥' });
    fireEvent.pointerDown(chip);
    fireEvent.mouseDown(chip);
    fireEvent.click(chip);
    expect(state()?.memo).toBe('점심 국밥');
    // 똑같이 친 것은 추천에서 빠진다. 남은 것이 없으면 줄째 없다
    expect(screen.queryByRole('group', { name: '자주 쓴 메모' })).toBeNull();
  });

  it('shows no memo row without suggestions', () => {
    render(<Harness initial={{ ...base, categoryId: 12 }} memos={{ 10: ['점심'] }} />);
    fireEvent.focus(screen.getByLabelText('메모'));
    expect(screen.queryByRole('group', { name: '자주 쓴 메모' })).toBeNull();
  });

  it('shortens long category names for the seven-cell row', () => {
    expect(shortName('카페·간식')).toBe('카페');
    expect(shortName('식비')).toBe('식비');
    expect(shortName('반려동물용품')).toBe('반려동…');
  });

  it('picks a category in place', () => {
    render(<Harness initial={base} />);
    fireEvent.click(screen.getByRole('radio', { name: '기타' }));
    expect(state()?.categoryId).toBe(12);
    expect(screen.getByRole('radio', { name: '기타' })).toHaveAttribute('aria-checked', 'true');
  });

  it('moves the date within the month only', () => {
    render(<Harness initial={{ ...base, occurredOn: '2026-11-01' }} />);
    expect(screen.getByRole('button', { name: '이전 날' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '다음 날' }));
    expect(state()?.occurredOn).toBe('2026-11-02');
    fireEvent.click(screen.getByRole('button', { name: '이전 날' }));
    expect(state()?.occurredOn).toBe('2026-11-01');
  });

  it('stops at the last day', () => {
    render(<Harness initial={{ ...base, occurredOn: '2026-11-30' }} />);
    expect(screen.getByRole('button', { name: '다음 날' })).toBeDisabled();
  });

  it('closes on dismiss without saving', () => {
    render(<Harness initial={{ ...base, amount: '100' }} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(state()).toBeNull();
    expect(actions.addEntry).not.toHaveBeenCalled();
  });
});

const data = (over: Partial<EntryContextData> = {}): EntryContextData => ({
  categories,
  methods,
  order: [99, 11, 10],
  defaultMethodId: 2,
  budget: { ym: '2026-11', left: 300_000 },
  ...over,
});

function Opener({ entry }: { entry?: EntryRow }) {
  const { openNew, openEdit } = useEntry();
  return (
    <>
      <button onClick={() => openNew()}>새 기록</button>
      <button onClick={() => openNew('2026-11-03')}>3일 기록</button>
      {entry && <button onClick={() => openEdit(entry)}>고치기</button>}
    </>
  );
}

function Reporter({ ym, left }: { ym: string; left: number }) {
  useReportBudget(ym, left);
  return null;
}

function DatePicker({ ymd }: { ymd: string | null }) {
  useReportDate(ymd);
  return null;
}

describe('EntryProvider', () => {
  const renderHost = (ym = '2026-11', extra?: React.ReactNode, d = data()) =>
    render(
      <ToastProvider>
        <EntryProvider data={d} ym={ym}>
          <Opener
            entry={{
              id: 4,
              amount: 12000,
              occurred_on: '2026-11-20',
              memo: null,
              category_id: 12,
              category_name: '기타',
              method_id: null,
              method_name: null,
              category_hue: 6,
            }}
          />
          {extra}
        </EntryProvider>
      </ToastProvider>,
    );

  it('opens today with the most recent visible category and the plan method', () => {
    renderHost();
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.getByRole('dialog', { name: '11월 28일 (토)' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '카페·간식' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByRole('button', { name: '지급 수단 체크' })).toBeInTheDocument();
    expect(document.querySelector('.entry-hint')).toHaveTextContent('생활비 30만 남음');
  });

  it('opens the 1st of another month and has no hint for an unknown month', () => {
    renderHost('2026-10');
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.getByRole('dialog', { name: '10월 1일 (목)' })).toBeInTheDocument();
    expect(document.querySelector('.entry-hint')).toBeEmptyDOMElement();
  });

  it('falls back to the first category when nothing was used yet', () => {
    renderHost('2026-11', null, data({ order: [] }));
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.getByRole('radio', { name: '식비' })).toHaveAttribute('aria-checked', 'true');
  });

  it('prefers the budget a screen reports for that month', async () => {
    renderHost('2026-11', <Reporter ym="2026-11" left={-50_000} />);
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(document.querySelector('.entry-hint')).toHaveTextContent('생활비 5만 넘음');
  });

  it('remembers an unsaved draft and reopens it on the next [+]', () => {
    vi.useFakeTimers();
    renderHost();
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    press('4', '5', '0', '0');
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.getByLabelText('금액 4,500원')).toBeInTheDocument();
    // 한 번 쓰면 잊는다. 빈 채로 닫으면 기억하지 않는다
    press('지우기', '지우기', '지우기', '지우기');
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.getByLabelText('금액 0원')).toBeInTheDocument();
  });

  it('opens a given date fresh even with a remembered draft', () => {
    vi.useFakeTimers();
    renderHost();
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    press('7');
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByRole('button', { name: '3일 기록' }));
    expect(screen.getByRole('dialog', { name: '11월 3일 (화)' })).toBeInTheDocument();
    expect(screen.getByLabelText('금액 0원')).toBeInTheDocument();
  });

  it('opens an existing row for editing', () => {
    renderHost();
    fireEvent.click(screen.getByRole('button', { name: '고치기' }));
    expect(screen.getByText('기록 수정')).toBeInTheDocument();
    expect(screen.getByLabelText('금액 12,000원')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '기타' })).toHaveAttribute('aria-checked', 'true');
  });

  it('opens [+] on the day a screen picked, inside the viewed month only', () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <ToastProvider>
        <EntryProvider data={data()} ym="2026-11">
          <Opener />
          <DatePicker ymd="2026-11-12" />
        </EntryProvider>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.getByRole('dialog', { name: '11월 12일 (목)' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    // 다른 달의 날이면 무시하고 오늘
    rerender(
      <ToastProvider>
        <EntryProvider data={data()} ym="2026-11">
          <Opener />
          <DatePicker ymd="2026-10-03" />
        </EntryProvider>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.getByRole('dialog', { name: '11월 28일 (토)' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    // 고른 화면이 사라지면 지운다
    rerender(
      <ToastProvider>
        <EntryProvider data={data()} ym="2026-11">
          <DatePicker ymd="2026-11-12" />
        </EntryProvider>
      </ToastProvider>,
    );
    rerender(
      <ToastProvider>
        <EntryProvider data={data()} ym="2026-11">
          <Opener />
        </EntryProvider>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.getByRole('dialog', { name: '11월 28일 (토)' })).toBeInTheDocument();
  });

  it('opens on the device day, even after midnight or a month end while the app stayed open', () => {
    vi.useFakeTimers();
    renderHost();
    clock.ymd = '2026-11-29';
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.getByRole('dialog', { name: '11월 29일 (일)' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    clock.ymd = '2026-12-01';
    // 보고 있는 달(11월)은 이제 이번 달이 아니다 - 그 달의 1일로 연다
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.getByRole('dialog', { name: '11월 1일 (일)' })).toBeInTheDocument();
    clock.ymd = '2026-11-28';
  });

  it('renders children at once and opens the sheet when the material arrives', async () => {
    let resolve!: (d: EntryContextData | null) => void;
    const promise = new Promise<EntryContextData | null>((r) => (resolve = r));
    render(
      <ToastProvider>
        <EntryProvider data={promise} ym="2026-11">
          <Opener />
        </EntryProvider>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => {
      resolve(data());
    });
    expect(await screen.findByRole('dialog', { name: '11월 28일 (토)' })).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  });

  it('keeps the screen and says so when the material could not be read', async () => {
    render(
      <ToastProvider>
        <EntryProvider data={Promise.resolve(null)} ym="2026-11">
          <Opener />
        </EntryProvider>
      </ToastProvider>,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('기록 시트를 불러오지 못했습니다');
  });

  it('forgets a screen budget when the screen goes away, falling back to the server value', () => {
    vi.useFakeTimers();
    const { rerender } = renderHost('2026-11', <Reporter ym="2026-11" left={-50_000} />);
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(document.querySelector('.entry-hint')).toHaveTextContent('생활비 5만 넘음');
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    rerender(
      <ToastProvider>
        <EntryProvider data={data()} ym="2026-11">
          <Opener />
        </EntryProvider>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(document.querySelector('.entry-hint')).toHaveTextContent('생활비 30만 남음');
  });

  it('does not restore a kept draft onto a different picked day', () => {
    vi.useFakeTimers();
    const tree = (picked: string | null) => (
      <ToastProvider>
        <EntryProvider data={data()} ym="2026-11">
          <Opener />
          <DatePicker ymd={picked} />
        </EntryProvider>
      </ToastProvider>
    );
    const { rerender } = render(tree(null));
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    press('7');
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    rerender(tree('2026-11-12'));
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.getByRole('dialog', { name: '11월 12일 (목)' })).toBeInTheDocument();
    expect(screen.getByLabelText('금액 0원')).toBeInTheDocument();
  });

  it('gives harmless defaults outside the provider', () => {
    render(<Opener />);
    fireEvent.click(screen.getByRole('button', { name: '새 기록' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    render(<Reporter ym="2026-11" left={1} />);
    render(<DatePicker ymd="2026-11-01" />);
  });
});
