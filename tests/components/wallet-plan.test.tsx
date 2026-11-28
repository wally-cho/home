import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
type Result = { ok: true; data: unknown } | { ok: false; error: string };
const a = vi.hoisted(() => {
  const ok = () =>
    vi.fn<(...args: unknown[]) => Promise<Result>>(async () => ({ ok: true, data: undefined }));
  return {
    setItemAmount: ok(),
    saveItem: ok(),
    archiveItem: ok(),
    restoreItem: ok(),
    skipItemThisMonth: ok(),
    clearOverride: ok(),
    saveGroup: ok(),
    archiveGroup: ok(),
    restoreGroup: ok(),
  };
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: nav.replace }) }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/actions', () => a);

import { PlanScreen, objectJosa, type PlanData } from '@/components/PlanScreen';
import { ToastProvider } from '@/components/ui/Toast';
import type { PlanGroup, PlanItem } from '@/lib/types';

const item = (id: number, over: Partial<PlanItem> = {}): PlanItem => ({
  id,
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
  regularAmount: over.regularAmount ?? over.amount ?? 0,
});

const group = (id: number, over: Partial<PlanGroup>, items: PlanItem[]): PlanGroup => ({
  id,
  kind: 'expense',
  name: `그룹${id}`,
  method: null,
  methodId: null,
  isVariable: false,
  rail: 'fixed',
  items,
  sum: items.reduce((s, i) => s + i.amount, 0),
  ...over,
});

const groups = (): PlanGroup[] => [
  group(1, { kind: 'income', name: '월급', rail: 'income' }, [
    item(11, { amount: 5_000_000, payDay: 25 }),
  ]),
  group(2, { name: '원리금', rail: 'debt' }, [
    item(21, {
      name: '주택대출 A',
      amount: 341_000,
      payDay: 8,
      loanId: 7,
      loanSuggestion: 341_200,
    }),
    item(22, { name: '주택대출 B', amount: 799_000, payDay: 32, memo: '변동', endYm: '2053-08' }),
    item(23, { name: '이자', amount: 90_000, regularAmount: 120_000, overridden: true }),
    item(24, { name: '쉬는것', amount: 0, overridden: true, skipped: true }),
  ]),
  group(3, { name: '현금', method: '현금', methodId: 2, rail: 'cash' }, [
    item(31, { name: '대출상환', amount: 1_000_000, accrues: true, accrued: 3_000_000 }),
    item(32, { name: '빈칸', amount: 0 }),
  ]),
  group(4, { name: '청약', rail: 'save' }, [item(41, { amount: 20_000, payDay: 6, memo: '청년' })]),
  group(5, { name: '생활비 유동', method: '수협', methodId: 3, isVariable: true, rail: 'var' }, [
    item(51, { amount: 600_000 }),
  ]),
];

const props = (over: Partial<PlanData> = {}): PlanData => {
  const g = over.groups ?? groups();
  let income = 0;
  let expense = 0;
  for (const x of g) {
    if (x.kind === 'income') income += x.sum;
    else expense += x.sum;
  }
  return {
    ym: '2026-11',
    groups: g,
    totals: { income, expense, budget: 600_000, balance: income - expense },
    spent: 416_000,
    methods: [
      { id: 2, name: '현금' },
      { id: 3, name: '수협' },
    ],
    loans: [{ id: 7, name: '주택대출 A' }],
    focusItemId: null,
    ...over,
  };
};

const view = (p: PlanData = props()) =>
  render(
    <ToastProvider>
      <PlanScreen {...p} />
    </ToastProvider>,
  );

const dialog = () => screen.getByRole('dialog');
const hit = (name: string) => screen.getByRole('button', { name });
const flush = () => act(async () => {});
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

beforeEach(() => {
  nav.replace.mockClear();
  for (const f of Object.values(a)) {
    f.mockClear();
    f.mockImplementation(async () => ({ ok: true, data: undefined }));
  }
});

describe('PlanScreen overview', () => {
  it('leads with the balance and splits income from spending', () => {
    view();
    const hero = document.querySelector('.ui-hero')!;
    expect(hero).toHaveTextContent('잔액');
    // 500 - (123 + 100 + 2 + 60) = 215
    expect(hero.querySelector('.ui-hero-value')).toHaveTextContent('215만');
    expect(hero.querySelector('.ui-hero-sub')).toHaveTextContent('수입 500 − 지출 285');
    expect(screen.getByRole('img', { name: '지출 구성과 수입 위치' })).toBeInTheDocument();
    const heads = [...document.querySelectorAll('.ui-section-head')].map((h) => h.textContent);
    expect(heads).toEqual(['수입500', '지출 285단위 만원']);
  });

  it('colours only the number when the balance is negative', () => {
    const g = groups();
    g[0].items[0].amount = 1_000_000;
    g[0].sum = 1_000_000;
    view(props({ groups: g }));
    expect(document.querySelector('.ui-hero-value')).toHaveClass('neg');
    expect(document.querySelector('.ui-hero-value')).toHaveTextContent('−185만');
  });

  it('skips the income section and stack when there is nothing to show', () => {
    view(props({ groups: [] }));
    expect(screen.queryByText('수입')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('draws groups collapsed with ⌄ and solo items with ›', () => {
    view();
    expect(hit('원리금')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('주택대출 A')).toBeNull();
    expect(hit('청약')).not.toHaveAttribute('aria-expanded');
    const solo = hit('청약').closest('.pl-head')!;
    expect(solo).toHaveTextContent('매월 6일 · 청년');
    expect(solo.querySelector('.ui-chev')).toHaveClass('is-right');
    expect(hit('현금').closest('.pl-head')).toHaveTextContent('현금 · 2개');
  });

  it('shows the variable budget with a bar that links to the log', () => {
    view();
    const card = hit('생활비 유동').closest('.pl-card')!;
    expect(card).toHaveTextContent('수협 · 예산');
    const link = within(card as HTMLElement).getByRole('link');
    expect(link).toHaveAttribute('href', '/wallet/log');
    expect(link).toHaveTextContent('41.6만 씀 · 18.4만 남음');
  });

  it('shows how much the variable budget is over', () => {
    view(props({ spent: 700_000 }));
    expect(document.querySelector('.pl-var')).toHaveTextContent('70만 씀 · 10만 넘음');
    expect(document.querySelector('.pl-var .neg')).toHaveTextContent('10만 넘음');
  });

  it('expands a group into editable sub-items with tags', () => {
    view();
    fireEvent.click(hit('원리금'));
    expect(hit('원리금')).toHaveAttribute('aria-expanded', 'true');
    const a1 = hit('주택대출 A').closest('.pl-it')!;
    expect(a1).toHaveTextContent('매월 8일');
    expect(within(a1 as HTMLElement).getByRole('link')).toHaveAttribute(
      'href',
      '/wallet/loans?loan=7',
    );
    expect(a1).toHaveTextContent('상환표 341,200원');
    expect(hit('주택대출 B').closest('.pl-it')).toHaveTextContent('매월 말일 · 변동 · ~2053.08');
    // 이 달만 바꾼 값과 건너뛴 달은 바로 고치지 않는다
    expect(hit('이자').closest('.pl-it')).toHaveTextContent('이 달만');
    expect(screen.queryByRole('textbox', { name: '이자 금액 (만원)' })).toBeNull();
    expect(hit('쉬는것').closest('.pl-it')).toHaveTextContent('건너뜀');
    expect(screen.getByRole('textbox', { name: '주택대출 A 금액 (만원)' })).toHaveValue('34.1');
    fireEvent.click(hit('현금'));
    expect(hit('대출상환').closest('.pl-it')).toHaveTextContent('적립 300만');
    expect(screen.getByRole('textbox', { name: '빈칸 금액 (만원)' })).toHaveClass('is-zero');
    fireEvent.click(hit('원리금'));
    expect(screen.queryByText('주택대출 A')).toBeNull();
  });
});

describe('PlanScreen inline amount', () => {
  const cell = () => screen.getByRole('textbox', { name: '주택대출 A 금액 (만원)' });

  it('saves from this month when leaving the field', async () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.focus(cell());
    fireEvent.change(cell(), { target: { value: '35' } });
    fireEvent.keyDown(cell(), { key: 'Enter' });
    fireEvent.blur(cell());
    await flush();
    expect(a.setItemAmount).toHaveBeenCalledWith(21, '2026-11', 350_000);
    // 무엇이 언제부터 바뀌었는지 말하고, 되돌리면 그 달의 이전 금액을 다시 쓴다
    expect(screen.getByRole('status')).toHaveTextContent('주택대출 A 11월부터 35만');
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await flush();
    expect(a.setItemAmount).toHaveBeenLastCalledWith(21, '2026-11', 341_000);
  });

  it('does nothing when unchanged and restores the formatting', async () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.change(cell(), { target: { value: '34.10' } });
    fireEvent.blur(cell());
    await flush();
    expect(a.setItemAmount).not.toHaveBeenCalled();
    expect(cell()).toHaveValue('34.1');
  });

  it('puts the old value back and says why when saving fails', async () => {
    a.setItemAmount.mockImplementationOnce(
      async () => ({ ok: false, error: '금액이 너무 큽니다' }) as never,
    );
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.change(cell(), { target: { value: '99999999' } });
    fireEvent.blur(cell());
    await flush();
    expect(cell()).toHaveValue('34.1');
    expect(screen.getByRole('status')).toHaveTextContent('금액이 너무 큽니다');
  });
});

describe('PlanScreen inline amount edge cases', () => {
  it('treats an emptied box as cancel, but writes an explicit 0', async () => {
    view();
    fireEvent.click(hit('원리금'));
    const cell = () => screen.getByRole('textbox', { name: '주택대출 A 금액 (만원)' });
    fireEvent.change(cell(), { target: { value: '  ' } });
    fireEvent.blur(cell());
    await flush();
    expect(a.setItemAmount).not.toHaveBeenCalled();
    expect(cell()).toHaveValue('34.1');
    fireEvent.change(cell(), { target: { value: '0' } });
    fireEvent.blur(cell());
    await flush();
    expect(a.setItemAmount).toHaveBeenCalledWith(21, '2026-11', 0);
  });

  it('does not rewrite an exact won amount when the shown text is unchanged', async () => {
    const g = groups();
    Object.assign(g[1].items[0], { amount: 366_891, regularAmount: 366_891 });
    view(props({ groups: g }));
    fireEvent.click(hit('원리금'));
    const cell = screen.getByRole('textbox', { name: '주택대출 A 금액 (만원)' });
    expect(cell).toHaveValue('36.69');
    fireEvent.blur(cell);
    await flush();
    expect(a.setItemAmount).not.toHaveBeenCalled();
  });
});

describe('PlanScreen item sheet', () => {
  it('opens a sub-item and saves its fields', async () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('주택대출 A'));
    const d = within(dialog());
    expect(d.getByRole('heading', { name: '주택대출 A' })).toBeInTheDocument();
    fireEvent.change(d.getByLabelText('이름'), { target: { value: '  주담대 A ' } });
    fireEvent.click(d.getByRole('button', { name: '주택대출 A 상환표 341,200원 넣기' }));
    expect(d.getByLabelText('금액 (만원)')).toHaveValue('34.12');
    fireEvent.change(d.getByLabelText('결제일'), { target: { value: '32' } });
    fireEvent.change(d.getByLabelText('시작월'), { target: { value: '2023-09' } });
    fireEvent.change(d.getByLabelText('종료월'), { target: { value: '2063-08' } });
    fireEvent.click(d.getByRole('button', { name: '종료월 지우기' }));
    fireEvent.change(d.getByLabelText('비고'), { target: { value: '고정' } });
    fireEvent.click(d.getByRole('switch', { name: '적립 표시' }));
    fireEvent.click(d.getByRole('button', { name: /저장$/ }));
    await flush();
    expect(a.saveItem).toHaveBeenCalledWith({
      id: 21,
      groupId: 2,
      name: '주담대 A',
      amount: 341_200,
      payDay: 32,
      startYm: '2023-09',
      endYm: null,
      memo: '고정',
      accrues: true,
      loanId: 7,
      onlyThisMonth: false,
      ym: '2026-11',
    });
    expect(screen.getByRole('status')).toHaveTextContent('11월부터 34.12만');
  });

  it('inserts the exact schedule amount and saves it to the won', async () => {
    const g = groups();
    g[1].items[0].loanSuggestion = 366_891;
    view(props({ groups: g }));
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('주택대출 A'));
    const d = within(dialog());
    fireEvent.click(d.getByRole('button', { name: '주택대출 A 상환표 366,891원 넣기' }));
    expect(d.getByLabelText('금액 (만원)')).toHaveValue('36.69');
    fireEvent.click(d.getByRole('button', { name: /저장$/ }));
    await flush();
    expect(a.saveItem).toHaveBeenCalledWith(expect.objectContaining({ id: 21, amount: 366_891 }));
  });

  it('typing over the inserted amount goes back to 만원 input', async () => {
    const g = groups();
    g[1].items[0].loanSuggestion = 366_891;
    view(props({ groups: g }));
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('주택대출 A'));
    const d = within(dialog());
    fireEvent.click(d.getByRole('button', { name: /넣기$/ }));
    fireEvent.change(d.getByLabelText('금액 (만원)'), { target: { value: '36.7' } });
    fireEvent.click(d.getByRole('button', { name: /저장$/ }));
    await flush();
    expect(a.saveItem).toHaveBeenCalledWith(expect.objectContaining({ amount: 367_000 }));
  });

  it('saves an untouched exact amount without rounding', async () => {
    const g = groups();
    Object.assign(g[3].items[0], { amount: 20_345, regularAmount: 20_345 });
    view(props({ groups: g }));
    fireEvent.click(hit('청약'));
    fireEvent.click(within(dialog()).getByRole('button', { name: /저장$/ }));
    await flush();
    expect(a.saveItem).toHaveBeenCalledWith(expect.objectContaining({ id: 41, amount: 20_345 }));
  });

  it('says so when an undo fails', async () => {
    a.restoreItem.mockResolvedValueOnce({ ok: false, error: '되돌리지 못했습니다' });
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('주택대출 A'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '삭제' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await flush();
    expect(screen.getByRole('status')).toHaveTextContent('되돌리지 못했습니다');
  });

  it('says so when undoing a group delete or a skip fails', async () => {
    a.restoreGroup.mockResolvedValueOnce({ ok: false, error: '그룹을 못 살렸습니다' });
    a.clearOverride.mockResolvedValueOnce({ ok: false, error: '건너뛰기를 못 풀었습니다' });
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('그룹 편집'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '삭제' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await flush();
    expect(screen.getByRole('status')).toHaveTextContent('그룹을 못 살렸습니다');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 260));
    });
    fireEvent.click(hit('청약'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '11월 건너뛰기' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await flush();
    expect(screen.getByRole('status')).toHaveTextContent('건너뛰기를 못 풀었습니다');
  });

  it('labels the save button by what it will do', () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('주택대출 B'));
    const d = within(dialog());
    expect(d.getByRole('button', { name: '저장' })).toBeInTheDocument();
    fireEvent.change(d.getByLabelText('금액 (만원)'), { target: { value: '80' } });
    expect(d.getByRole('button', { name: '11월부터 저장' })).toBeInTheDocument();
    fireEvent.click(d.getByRole('switch', { name: '이 달만 수정 (11월)' }));
    expect(d.getByRole('button', { name: '11월만 저장' })).toBeInTheDocument();
  });

  it('keeps the "this month only" switch right under the amount', () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('주택대출 B'));
    const fields = [...dialog().querySelectorAll('label, [role="switch"]')].map(
      (el) => el.textContent || el.getAttribute('aria-labelledby'),
    );
    const amount = fields.indexOf('금액 (만원)');
    const sw = [...dialog().querySelectorAll('label, [role="switch"]')].findIndex(
      (el) => el.getAttribute('role') === 'switch',
    );
    // 금액 · 결제일 다음이 곧 이 달만 스위치다
    expect(sw - amount).toBe(2);
  });

  it('applies "this month only" on save, not on toggle', async () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('주택대출 B'));
    const d = within(dialog());
    fireEvent.click(d.getByRole('switch', { name: '이 달만 수정 (11월)' }));
    expect(a.saveItem).not.toHaveBeenCalled();
    fireEvent.change(d.getByLabelText('금액 (만원)'), { target: { value: '70' } });
    fireEvent.click(d.getByRole('button', { name: /저장$/ }));
    await flush();
    expect(a.saveItem).toHaveBeenCalledWith(
      expect.objectContaining({ id: 22, amount: 700_000, onlyThisMonth: true, payDay: 32 }),
    );
    expect(screen.getByRole('status')).toHaveTextContent('11월에만 70만');
  });

  it('turning "this month only" off reverts to the regular amount, written on save', async () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('이자'));
    const d = within(dialog());
    expect(d.getByLabelText('금액 (만원)')).toHaveValue('9');
    const sw = d.getByRole('switch', { name: '이 달만 수정 (11월)' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(sw);
    expect(a.clearOverride).not.toHaveBeenCalled();
    expect(d.getByLabelText('금액 (만원)')).toHaveValue('12');
    fireEvent.click(d.getByRole('button', { name: /저장$/ }));
    await flush();
    expect(a.saveItem).toHaveBeenCalledWith(
      expect.objectContaining({ id: 23, amount: 120_000, onlyThisMonth: false }),
    );
  });

  it('shows a save error inside the sheet', async () => {
    a.saveItem.mockImplementationOnce(
      async () => ({ ok: false, error: '종료월이 시작월보다 앞섭니다' }) as never,
    );
    view();
    fireEvent.click(hit('청약'));
    fireEvent.click(within(dialog()).getByRole('button', { name: /저장$/ }));
    await flush();
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('종료월이 시작월보다 앞섭니다');
  });

  it('cancel writes nothing', () => {
    view();
    fireEvent.click(hit('청약'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '취소' }));
    expect(a.saveItem).not.toHaveBeenCalled();
    expect(a.clearOverride).not.toHaveBeenCalled();
  });

  it('adds a sub-item to a group', async () => {
    view();
    fireEvent.click(hit('현금'));
    fireEvent.click(hit('+ 세부항목'));
    const d = within(dialog());
    expect(d.getByRole('heading', { name: '세부항목 추가' })).toBeInTheDocument();
    expect(d.queryByRole('switch', { name: /이 달만/ })).toBeNull();
    expect(d.queryByRole('button', { name: '삭제' })).toBeNull();
    fireEvent.change(d.getByLabelText('금액 (만원)'), { target: { value: '3' } });
    fireEvent.click(d.getByRole('button', { name: /저장$/ }));
    await flush();
    expect(a.saveItem).toHaveBeenCalledWith(
      expect.objectContaining({ id: null, groupId: 3, name: '새 항목', amount: 30_000 }),
    );
  });

  it('archives a sub-item and offers undo', async () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('주택대출 A'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '삭제' }));
    await flush();
    expect(a.archiveItem).toHaveBeenCalledWith(21);
    expect(screen.getByRole('status')).toHaveTextContent('주택대출 A를 지웠습니다');
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(a.restoreItem).toHaveBeenCalledWith(21);
  });

  it('deleting a solo item archives its group, with undo', async () => {
    view();
    fireEvent.click(hit('청약'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '삭제' }));
    await flush();
    expect(a.archiveGroup).toHaveBeenCalledWith(4);
    expect(screen.getByRole('status')).toHaveTextContent('청약을 지웠습니다');
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(a.restoreGroup).toHaveBeenCalledWith(4);
  });

  it('skips this month with undo', async () => {
    view();
    fireEvent.click(hit('청약'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '11월 건너뛰기' }));
    await flush();
    expect(a.skipItemThisMonth).toHaveBeenCalledWith(41, '2026-11');
    expect(screen.getByRole('status')).toHaveTextContent('11월은 건너뜁니다');
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(a.clearOverride).toHaveBeenCalledWith(41, '2026-11');
  });

  it('skipping an overridden item gives no undo (it would drop the amount)', async () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('이자'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '11월 건너뛰기' }));
    await flush();
    expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull();
  });

  it('a skipped item only offers to undo the skip', async () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('쉬는것'));
    const d = within(dialog());
    expect(d.queryByLabelText('금액 (만원)')).toBeNull();
    fireEvent.click(d.getByRole('button', { name: '건너뛰기 취소' }));
    await flush();
    expect(a.clearOverride).toHaveBeenCalledWith(24, '2026-11');
    expect(screen.getByRole('status')).toHaveTextContent('11월에도 냅니다');
  });

  it('a skipped item sheet can be closed', () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('쉬는것'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '닫기' }));
    expect(a.clearOverride).not.toHaveBeenCalled();
  });

  it('keeps a typed amount when turning "this month only" off', () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('이자'));
    const d = within(dialog());
    fireEvent.change(d.getByLabelText('금액 (만원)'), { target: { value: '10' } });
    fireEvent.click(d.getByRole('switch', { name: '이 달만 수정 (11월)' }));
    expect(d.getByLabelText('금액 (만원)')).toHaveValue('10');
  });

  it('a solo item sheet leads to adding a sibling once it has closed', async () => {
    view();
    fireEvent.click(hit('청약'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '+ 세부항목' }));
    // 앞 시트가 자기 history 항목을 걷은 뒤에 연다
    await wait(400);
    expect(within(dialog()).getByRole('heading', { name: '세부항목 추가' })).toBeInTheDocument();
  });

  it('goes from a solo item sheet to the group sheet', async () => {
    view();
    fireEvent.click(hit('청약'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '그룹 편집' }));
    await wait(400);
    expect(within(dialog()).getByLabelText('지급 수단')).toBeInTheDocument();
  });
});

describe('PlanScreen group sheet', () => {
  it('edits a group', async () => {
    view();
    fireEvent.click(hit('현금'));
    fireEvent.click(hit('그룹 편집'));
    const d = within(dialog());
    expect(d.queryByLabelText('종류')).toBeNull();
    fireEvent.change(d.getByLabelText('이름'), { target: { value: '현금 봉투' } });
    fireEvent.change(d.getByLabelText('지급 수단'), { target: { value: '0' } });
    fireEvent.click(d.getByRole('switch', { name: '유동 예산' }));
    fireEvent.click(d.getByRole('button', { name: /저장$/ }));
    await flush();
    expect(a.saveGroup).toHaveBeenCalledWith({
      id: 3,
      name: '현금 봉투',
      methodId: null,
      isVariable: true,
      kind: 'expense',
    });
  });

  it('adds an income group (no variable switch)', async () => {
    view();
    fireEvent.click(hit('+ 그룹 추가'));
    const d = within(dialog());
    expect(d.getByRole('heading', { name: '그룹 추가' })).toBeInTheDocument();
    fireEvent.change(d.getByLabelText('이름'), { target: { value: '부수입' } });
    fireEvent.change(d.getByLabelText('종류'), { target: { value: 'income' } });
    expect(d.queryByRole('switch', { name: '유동 예산' })).toBeNull();
    fireEvent.change(d.getByLabelText('지급 수단'), { target: { value: '3' } });
    fireEvent.click(d.getByRole('button', { name: /저장$/ }));
    await flush();
    expect(a.saveGroup).toHaveBeenCalledWith({
      id: null,
      name: '부수입',
      methodId: 3,
      isVariable: false,
      kind: 'income',
    });
  });

  it('shows a save error', async () => {
    a.saveGroup.mockImplementationOnce(
      async () => ({ ok: false, error: '이름을 넣어주세요' }) as never,
    );
    view();
    fireEvent.click(hit('+ 그룹 추가'));
    fireEvent.click(within(dialog()).getByRole('button', { name: /저장$/ }));
    await flush();
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('이름을 넣어주세요');
  });

  it('archives a group with undo, and cancel writes nothing', async () => {
    view();
    fireEvent.click(hit('원리금'));
    fireEvent.click(hit('그룹 편집'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '삭제' }));
    await flush();
    expect(a.archiveGroup).toHaveBeenCalledWith(2);
    expect(screen.getByRole('status')).toHaveTextContent('원리금을 지웠습니다');
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(a.restoreGroup).toHaveBeenCalledWith(2);
  });

  it('cancel closes without writing', () => {
    view();
    fireEvent.click(hit('+ 그룹 추가'));
    fireEvent.click(within(dialog()).getByRole('button', { name: '취소' }));
    expect(a.saveGroup).not.toHaveBeenCalled();
  });
});

describe('PlanScreen deep link', () => {
  it('clears ?item= from the address first, then opens that item', async () => {
    window.history.replaceState({ keep: 1 }, '', '/wallet/plan?m=2026-11&item=22');
    view(props({ focusItemId: 22 }));
    // 시트가 history 항목을 쌓기 전에 주소부터 고친다. 서버에 다시 묻지 않는다
    expect(window.location.search).toBe('?m=2026-11');
    expect(nav.replace).not.toHaveBeenCalled();
    await wait(0);
    expect(within(dialog()).getByRole('heading', { name: '주택대출 B' })).toBeInTheDocument();
    expect(hit('원리금')).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens a solo item without expanding anything', async () => {
    window.history.replaceState(null, '', '/wallet/plan?item=41');
    view(props({ focusItemId: 41 }));
    await wait(0);
    expect(window.location.search).toBe('');
    expect(within(dialog()).getByRole('heading', { name: '청약' })).toBeInTheDocument();
    expect(hit('원리금')).toHaveAttribute('aria-expanded', 'false');
  });

  it('ignores an unknown item but still clears the param', async () => {
    window.history.replaceState(null, '', '/wallet/plan?item=999');
    view(props({ focusItemId: 999 }));
    await wait(0);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('opens an item whose id arrives later, keeping an already open group', async () => {
    window.history.replaceState(null, '', '/wallet/plan');
    const at = (id: number | null) => (
      <ToastProvider>
        <PlanScreen {...props({ focusItemId: id })} />
      </ToastProvider>
    );
    const { rerender } = view();
    fireEvent.click(hit('현금'));
    rerender(at(31));
    await wait(0);
    expect(within(dialog()).getByRole('heading', { name: '대출상환' })).toBeInTheDocument();
    expect(hit('현금')).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('objectJosa', () => {
  it('picks 을/를 by the last syllable', () => {
    expect(objectJosa('청약')).toBe('을');
    expect(objectJosa('스트리밍')).toBe('을');
    expect(objectJosa('넷플릭스')).toBe('를');
    expect(objectJosa('GPT')).toBe('를');
    expect(objectJosa('주택대출 A')).toBe('를');
    expect(objectJosa('Netflix 1')).toBe('을');
    expect(objectJosa('KTX')).toBe('를');
    expect(objectJosa('HBO')).toBe('를');
    expect(objectJosa('곰L')).toBe('을');
    expect(objectJosa('(?)')).toBe('을');
  });
});
