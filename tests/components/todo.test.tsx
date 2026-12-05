import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';

const actions = vi.hoisted(() => ({
  addTodo: vi.fn(),
  updateTodo: vi.fn(),
  completeTodo: vi.fn(),
  reopenTodo: vi.fn(),
  recompleteTodo: vi.fn(),
  deleteTodo: vi.fn(),
  restoreTodo: vi.fn(),
}));
vi.mock('@/lib/actions', () => actions);
const nav = vi.hoisted(() => ({ path: '/todo' as string | null }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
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

import { TodoSheet, type OpenBrief, type TodoDraft } from '@/components/todo/TodoSheet';
import {
  TodoProvider,
  useReportAssignee,
  useTodo,
  type TodoContextData,
} from '@/components/todo/TodoHost';
import {
  CHECK_DWELL_MS,
  COLLAPSE_MS,
  TodoSummaryScreen,
  matchesWho,
} from '@/components/todo/TodoSummaryScreen';
import { TodoDoneScreen } from '@/components/todo/TodoDoneScreen';
import { PersonDot } from '@/components/todo/TodoRow';
import { ToastProvider } from '@/components/ui/Toast';
import { QuickProvider, useQuick } from '@/components/shell/quick';
import type { TodoRow } from '@/lib/todo';

const members = [
  { kakao_id: 'me', name: '가람', hue: 0 },
  { kakao_id: 'you', name: '나래', hue: 1 },
];
const ctx: TodoContextData = { members, me: 'me' };

const todo = (over: Partial<TodoRow> = {}): TodoRow => ({
  id: 1,
  title: '분리수거',
  memo: null,
  assignee: null,
  done_at: null,
  done_by: null,
  created_by: 'me',
  ...over,
});

const ok = (data: unknown = undefined) => ({ ok: true, data });
/** reopenTodo의 답. 되돌리기가 이 시각·사람을 그대로 되살린다 */
const prev = { prevDoneAt: '2026-11-27 09:30:00', prevDoneBy: 'you' };
const reopened = () => ok(prev);

beforeEach(() => {
  Object.values(actions).forEach((f) => f.mockReset().mockResolvedValue(ok()));
  actions.reopenTodo.mockResolvedValue(reopened());
  actions.addTodo.mockResolvedValue(ok({ id: 77 }));
  nav.path = '/todo';
  clock.ymd = '2026-11-28';
  window.history.replaceState(null, '', '/todo');
});
afterEach(() => {
  vi.useRealTimers();
  document.body.className = '';
});

function SheetHarness({ initial, open }: { initial: TodoDraft | null; open?: OpenBrief[] }) {
  const [draft, setDraft] = useState<TodoDraft | null>(initial);
  return (
    <ToastProvider>
      <TodoSheet draft={draft} setDraft={setDraft} members={members} me="me" open={open} />
      <pre data-testid="state">{draft ? JSON.stringify(draft) : 'closed'}</pre>
    </ToastProvider>
  );
}
const state = () => {
  const t = screen.getByTestId('state').textContent ?? '';
  return t === 'closed' ? null : (JSON.parse(t) as TodoDraft);
};
const blank: TodoDraft = {
  id: null,
  title: '',
  memo: '',
  assignee: null,
  done: false,
};
const radio = (group: string, name: string | RegExp) =>
  screen
    .getAllByRole('radio')
    .find(
      (r) =>
        r.closest(`[aria-label="${group}"]`) &&
        (typeof name === 'string' ? r.textContent === name : name.test(r.textContent ?? '')),
    ) as HTMLElement;

describe('TodoSheet', () => {
  it('opens with 같이, no due or repeat rows, and focuses the title', () => {
    render(<SheetHarness initial={blank} />);
    expect(screen.getByLabelText('할 일')).toHaveFocus();
    expect(radio('담당', '같이')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('radiogroup', { name: '기한' })).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: '반복' })).toBeNull();
    // 나를 맨 앞에, 상대는 이름으로
    const people = screen
      .getAllByRole('radio')
      .filter((r) => r.closest('[aria-label="담당"]'))
      .map((r) => r.textContent);
    expect(people).toEqual(['나', '나래', '같이']);
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
  });

  it('saves on the keyboard done key with just a title', async () => {
    render(<SheetHarness initial={blank} />);
    const title = screen.getByLabelText('할 일');
    fireEvent.change(title, { target: { value: '  화분 물 주기 ' } });
    fireEvent.keyDown(title, { key: 'Enter' });
    await waitFor(() => expect(state()).toBeNull());
    expect(actions.addTodo).toHaveBeenCalledWith({
      title: '화분 물 주기',
      memo: null,
      assignee: null,
    });
    // 토스트 없이 닫는다
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('adds once on two Enters in the same frame', async () => {
    let finish: (v: unknown) => void = () => {};
    actions.addTodo.mockReturnValueOnce(new Promise((r) => (finish = r)));
    render(<SheetHarness initial={blank} />);
    const title = screen.getByLabelText('할 일');
    fireEvent.change(title, { target: { value: '화분' } });
    const save = screen.getByRole('button', { name: '저장' });
    // 한 act 안 = 다시 그리기 전에 들어온 입력들(busy가 아직 false인 프레임)
    act(() => {
      fireEvent.keyDown(title, { key: 'Enter' });
      fireEvent.keyDown(title, { key: 'Enter' });
      save.click();
    });
    expect(actions.addTodo).toHaveBeenCalledTimes(1);
    await act(async () => finish(ok({ id: 7 })));
    await waitFor(() => expect(state()).toBeNull());
  });

  it('says 이미 있음 when an open item has the same title, without blocking the save', async () => {
    render(<SheetHarness initial={blank} open={[{ title: '분리수거' }, { title: '책장 정리' }]} />);
    const title = screen.getByLabelText('할 일');
    fireEvent.change(title, { target: { value: '장보기' } });
    expect(screen.queryByText('이미 있음')).toBeNull();
    fireEvent.change(title, { target: { value: ' 분리수거 ' } });
    expect(screen.getByText('이미 있음')).toHaveClass('todo-dup');
    fireEvent.change(title, { target: { value: '책장 정리' } });
    expect(screen.getByText('이미 있음')).toHaveClass('todo-dup');
    expect(screen.getByRole('button', { name: '저장' })).toBeEnabled();
    // 같이 칩에도 반반 점
    expect(radio('담당', '같이').querySelector('i')?.getAttribute('style')).toContain(
      'linear-gradient',
    );
  });

  it('ignores Enter with an empty title or while composing', () => {
    render(<SheetHarness initial={blank} />);
    const title = screen.getByLabelText('할 일');
    fireEvent.keyDown(title, { key: 'Enter' });
    fireEvent.change(title, { target: { value: '가' } });
    fireEvent.keyDown(title, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(title, { key: 'a' });
    expect(actions.addTodo).not.toHaveBeenCalled();
  });

  it('keeps every chip of a burst and sends no due or repeat', async () => {
    render(<SheetHarness initial={blank} />);
    act(() => {
      radio('담당', '나래').click();
      radio('담당', '나').click();
    });
    expect(state()).toMatchObject({ assignee: 'me' });
    fireEvent.change(screen.getByLabelText('할 일'), { target: { value: '장보기' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(actions.addTodo).toHaveBeenCalled());
    expect(actions.addTodo).toHaveBeenCalledWith({ title: '장보기', memo: null, assignee: 'me' });
  });

  it('adds a memo only when asked', () => {
    render(<SheetHarness initial={blank} />);
    expect(screen.queryByLabelText('메모')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ 메모' }));
    fireEvent.change(screen.getByLabelText('메모'), { target: { value: '서랍 위' } });
    expect(state()?.memo).toBe('서랍 위');
  });

  it('edits without focusing the title, saves, and shows the server message on failure', async () => {
    actions.updateTodo.mockResolvedValueOnce({ ok: false, error: '할 일을 적어주세요' });
    render(<SheetHarness initial={{ ...blank, id: 7, title: '장보기', memo: '우유' }} />);
    expect(screen.getByLabelText('할 일')).not.toHaveFocus();
    expect(screen.getByLabelText('메모')).toHaveValue('우유');
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('할 일을 적어주세요');
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(state()).toBeNull());
    expect(actions.updateTodo).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 7, title: '장보기', memo: '우유' }),
    );
  });

  it('deletes with an undo toast that restores', async () => {
    render(<SheetHarness initial={{ ...blank, id: 7, title: '책장 정리' }} />);
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(state()).toBeNull());
    expect(actions.deleteTodo).toHaveBeenCalledWith(7);
    expect(screen.getByRole('status')).toHaveTextContent('책장 정리 지움');
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(actions.restoreTodo).toHaveBeenCalledWith(7));
  });

  it('reports a failed delete and a failed restore', async () => {
    actions.deleteTodo.mockResolvedValueOnce({ ok: false, error: '없는 할 일입니다' });
    const { unmount } = render(<SheetHarness initial={{ ...blank, id: 7, title: 'x' }} />);
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('없는 할 일입니다');
    unmount();
    actions.restoreTodo.mockResolvedValueOnce({ ok: false, error: '되살리지 못함' });
    render(<SheetHarness initial={{ ...blank, id: 8, title: 'y' }} />);
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    fireEvent.click(await screen.findByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('되살리지 못함'));
  });

  it('offers 다시 열기 for a finished item with an undo', async () => {
    render(<SheetHarness initial={{ ...blank, id: 9, title: '분리수거', done: true }} />);
    expect(screen.queryByRole('button', { name: '삭제' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '다시 열기' }));
    await waitFor(() => expect(state()).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent(/^다시 열었습니다/);
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    // 새로 끝내는 것이 아니라 원래 끝낸 시각·사람을 되살린다
    await waitFor(() =>
      expect(actions.recompleteTodo).toHaveBeenCalledWith(9, {
        doneAt: prev.prevDoneAt,
        doneBy: prev.prevDoneBy,
      }),
    );
    expect(actions.completeTodo).not.toHaveBeenCalled();
  });

  it('offers no undo when the reopened item had nothing to restore', async () => {
    actions.reopenTodo.mockResolvedValueOnce(ok({ prevDoneAt: null, prevDoneBy: null }));
    render(<SheetHarness initial={{ ...blank, id: 9, title: 'z', done: true }} />);
    fireEvent.click(screen.getByRole('button', { name: '다시 열기' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('다시 열었습니다'));
    expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull();
  });

  it('reports failures to reopen and to undo the reopen', async () => {
    actions.reopenTodo.mockResolvedValueOnce({ ok: false, error: '다시 못 엶' });
    const { unmount } = render(
      <SheetHarness initial={{ ...blank, id: 9, title: 'z', done: true }} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '다시 열기' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('다시 못 엶');
    unmount();
    actions.recompleteTodo.mockResolvedValueOnce({ ok: false, error: '못 끝냄' });
    render(<SheetHarness initial={{ ...blank, id: 9, title: 'z', done: true }} />);
    fireEvent.click(screen.getByRole('button', { name: '다시 열기' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^다시 열었습니다/));
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('못 끝냄'));
  });
});

function Opener({ t }: { t?: TodoRow }) {
  const { openNew, openEdit } = useTodo();
  const quick = useQuick();
  return (
    <>
      <button onClick={openNew}>새로</button>
      <button onClick={() => quick.open('todo')}>빠른 실행</button>
      {t && <button onClick={() => openEdit(t)}>고치기</button>}
    </>
  );
}
function Assignee({ a }: { a: string | null | undefined }) {
  useReportAssignee(a);
  return null;
}
const host = (data: TodoContextData | Promise<TodoContextData | null>, extra?: React.ReactNode) => (
  <ToastProvider>
    <QuickProvider>
      <TodoProvider data={data}>
        <Opener
          t={todo({
            id: 3,
            title: '관리비',
            assignee: 'you',
            memo: 'm',
          })}
        />
        {extra}
      </TodoProvider>
    </QuickProvider>
  </ToastProvider>
);

describe('TodoProvider', () => {
  it('opens a blank sheet from the quick action key and an edit sheet from a row', () => {
    vi.useFakeTimers();
    render(host(ctx));
    fireEvent.click(screen.getByRole('button', { name: '빠른 실행' }));
    expect(screen.getByRole('dialog', { name: '할 일 추가' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByRole('button', { name: '고치기' }));
    expect(screen.getByRole('dialog', { name: '할 일 고치기' })).toBeInTheDocument();
    expect(screen.getByLabelText('할 일')).toHaveValue('관리비');
    expect(radio('담당', '나래')).toHaveAttribute('aria-checked', 'true');
  });

  it('keeps a new item closed without saving and brings it back on the next open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(host(ctx));
    fireEvent.click(screen.getByRole('button', { name: '새로' }));
    fireEvent.change(screen.getByLabelText('할 일'), { target: { value: '임시 메모' } });
    fireEvent.click(radio('담당', '나'));
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    // 고치던 것을 닫아도 남겨둔 새 할 일은 그대로
    fireEvent.click(screen.getByRole('button', { name: '고치기' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByRole('button', { name: '새로' }));
    expect(screen.getByLabelText('할 일')).toHaveValue('임시 메모');
    expect(radio('담당', '나')).toHaveAttribute('aria-checked', 'true');
    // 저장하면 남지 않는다
    fireEvent.keyDown(screen.getByLabelText('할 일'), { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByRole('button', { name: '새로' }));
    expect(screen.getByLabelText('할 일')).toHaveValue('');
  });

  it('drops an empty new item instead of keeping it', () => {
    vi.useFakeTimers();
    render(host(ctx));
    fireEvent.click(screen.getByRole('button', { name: '새로' }));
    fireEvent.change(screen.getByLabelText('할 일'), { target: { value: '   ' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByRole('button', { name: '새로' }));
    expect(screen.getByLabelText('할 일')).toHaveValue('');
  });

  it('confirms a save opened outside the area with a toast that reopens it for editing', async () => {
    nav.path = '/';
    render(host(ctx));
    fireEvent.click(screen.getByRole('button', { name: '빠른 실행' }));
    fireEvent.change(screen.getByLabelText('할 일'), { target: { value: ' 화분 ' } });
    fireEvent.keyDown(screen.getByLabelText('할 일'), { key: 'Enter' });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('할 일 추가 · 화분'));
    const edit = within(screen.getByRole('status')).getByRole('button', { name: '고치기' });
    fireEvent.click(edit);
    expect(await screen.findByRole('dialog', { name: '할 일 고치기' })).toBeInTheDocument();
    expect(screen.getByLabelText('할 일')).toHaveValue('화분');
  });

  it('stays quiet on save inside the area - the row flashes there', async () => {
    render(host(ctx));
    fireEvent.click(screen.getByRole('button', { name: '새로' }));
    fireEvent.change(screen.getByLabelText('할 일'), { target: { value: '화분' } });
    fireEvent.keyDown(screen.getByLabelText('할 일'), { key: 'Enter' });
    await waitFor(() => expect(actions.addTodo).toHaveBeenCalled());
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('defaults the assignee to the filter a screen reports', () => {
    render(host(ctx, <Assignee a="me" />));
    fireEvent.click(screen.getByRole('button', { name: '새로' }));
    expect(radio('담당', '나')).toHaveAttribute('aria-checked', 'true');
  });

  it('waits for the material and then opens, or says it failed', async () => {
    let resolve!: (d: TodoContextData | null) => void;
    const p = new Promise<TodoContextData | null>((r) => (resolve = r));
    const { unmount } = render(host(p));
    fireEvent.click(screen.getByRole('button', { name: '새로' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => resolve(ctx));
    expect(await screen.findByRole('dialog', { name: '할 일 추가' })).toBeInTheDocument();
    unmount();

    render(host(Promise.resolve(null)));
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: '새로' }));
    expect(screen.getByRole('status')).toHaveTextContent('할 일 시트를 불러오지 못했습니다');
  });

  it('tells a waiting tap when the material fails', async () => {
    let reject!: (e: Error) => void;
    const p = new Promise<TodoContextData | null>((_, r) => (reject = r));
    render(host(p));
    fireEvent.click(screen.getByRole('button', { name: '새로' }));
    await act(async () => reject(new Error('x')));
    expect(screen.getByRole('status')).toHaveTextContent('할 일 시트를 불러오지 못했습니다');
  });

  it('gives harmless defaults outside the provider', () => {
    render(<Opener />);
    fireEvent.click(screen.getByRole('button', { name: '새로' }));
    render(<Assignee a="me" />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

/** 열린 할 일, 만든 순 */
const openList = (): TodoRow[] => [
  todo({ id: 1, title: '세탁소', assignee: 'me' }),
  todo({ id: 2, title: '분리수거' }),
  todo({ id: 3, title: '관리비 이체', assignee: 'you', memo: '계좌' }),
  todo({ id: 4, title: '장보기', assignee: 'me' }),
  todo({ id: 5, title: '자동차 검사', assignee: 'you' }),
  todo({ id: 6, title: '책장 정리' }),
];
const titles = () => [...document.querySelectorAll('.todo-item-title')].map((t) => t.textContent);

const summary = (list = openList(), who: string | null = null, extra?: React.ReactNode) => (
  <ToastProvider>
    <QuickProvider>
      <TodoProvider data={ctx}>
        <TodoSummaryScreen open={list} members={members} me="me" who={who} />
        {extra}
      </TodoProvider>
    </QuickProvider>
  </ToastProvider>
);

describe('TodoSummaryScreen', () => {
  it('lists everything in one card in the order given, without group heads', () => {
    render(summary());
    expect(titles()).toEqual([
      '세탁소',
      '분리수거',
      '관리비 이체',
      '장보기',
      '자동차 검사',
      '책장 정리',
    ]);
    expect(document.querySelectorAll('.todo .ui-card')).toHaveLength(1);
    expect(document.querySelector('.ui-section-head')).toBeNull();
  });

  it('writes only the person on the second line', () => {
    render(summary());
    const sub = (title: string) =>
      screen.getByText(title).closest('.todo-item')?.querySelector('.todo-item-sub')?.textContent;
    expect(sub('세탁소')).toBe('나');
    expect(sub('분리수거')).toBe('같이');
    expect(sub('자동차 검사')).toBe('나래');
    expect(screen.getByRole('img', { name: '메모 있음' })).toBeInTheDocument();
  });

  it('filters by person from chips and the URL, dropping the person label', () => {
    render(summary());
    fireEvent.click(screen.getByRole('button', { name: '나래' }));
    // 주소에 회원번호가 찍히지 않는다
    expect(window.location.search).toBe('?who=partner');
    expect(screen.queryByText('세탁소')).toBeNull();
    expect(screen.getByText('관리비 이체')).toBeInTheDocument();
    expect(
      screen.getByText('관리비 이체').closest('.todo-item')?.querySelector('.todo-person'),
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '같이' }));
    expect(window.location.search).toBe('?who=together');
    // 같이 칩도 줄과 같은 반반 점
    expect(
      screen.getByRole('button', { name: '같이' }).querySelector('i')?.getAttribute('style'),
    ).toContain('linear-gradient');
    expect(screen.getByText('분리수거')).toBeInTheDocument();
    expect(screen.queryByText('관리비 이체')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '전체' }));
    expect(window.location.search).toBe('');
  });

  it('matches who: me excludes shared, both is shared only', () => {
    const shared = todo({ assignee: null });
    const mine = todo({ assignee: 'me' });
    expect(matchesWho(shared, 'me', 'me')).toBe(false);
    expect(matchesWho(mine, 'me', 'me')).toBe(true);
    expect(matchesWho(shared, 'both', 'me')).toBe(true);
    expect(matchesWho(mine, 'me', null)).toBe(false);
    expect(matchesWho(mine, null, 'me')).toBe(true);
  });

  it('shows filter-specific empty states with an add button', () => {
    const empty: TodoRow[] = [];
    const { unmount } = render(summary(empty));
    expect(screen.getByText('할 일이 없습니다')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '할 일 추가' }));
    expect(screen.getByRole('dialog', { name: '할 일 추가' })).toBeInTheDocument();
    unmount();
    for (const [who, text] of [
      ['me', '나에게 맡긴 일이 없습니다'],
      ['you', '나래에게 맡긴 일이 없습니다'],
      ['both', '같이 할 일이 없습니다'],
      ['ghost', '그 사람에게 맡긴 일이 없습니다'],
    ]) {
      const r = render(summary(empty, who));
      expect(screen.getByText(text)).toBeInTheDocument();
      r.unmount();
    }
  });

  it('hides the chips when there is only one member', () => {
    render(
      <ToastProvider>
        <TodoSummaryScreen open={openList()} members={[members[0]]} me="me" who={null} />
      </ToastProvider>,
    );
    expect(screen.queryByRole('group', { name: '담당' })).toBeNull();
  });

  it('checks optimistically: fill and strike, dwell, collapse, then a toast', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    actions.completeTodo.mockResolvedValue(ok({ alreadyDone: false }));
    render(summary());
    fireEvent.click(screen.getByRole('checkbox', { name: '분리수거 끝내기' }));
    const row = screen.getByText('분리수거').closest('.todo-item') as HTMLElement;
    expect(row).toHaveClass('is-checked');
    expect(actions.completeTodo).toHaveBeenCalledWith(2);
    // 두 번 눌러도 한 번
    fireEvent.click(screen.getByRole('checkbox', { name: '분리수거 끝내기' }));
    expect(actions.completeTodo).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/^분리수거 끝되돌리기$/),
    );
    act(() => {
      vi.advanceTimersByTime(CHECK_DWELL_MS);
    });
    expect(row).toHaveClass('is-leaving');
    act(() => {
      vi.advanceTimersByTime(COLLAPSE_MS);
    });
    expect(screen.queryByText('분리수거')).toBeNull();
    // 되돌리기 - 줄이 돌아오고 다시 연다
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(screen.getByText('분리수거')).toBeInTheDocument();
    await waitFor(() => expect(actions.reopenTodo).toHaveBeenCalledWith(2));
  });

  it('says when the undo failed', async () => {
    actions.reopenTodo.mockResolvedValueOnce({ ok: false, error: '되돌림 실패' });
    render(summary());
    fireEvent.click(screen.getByRole('checkbox', { name: '세탁소 끝내기' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/^세탁소 끝/);
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('되돌림 실패'));
  });

  it('brings the row back with the reason when checking fails', async () => {
    actions.completeTodo.mockResolvedValueOnce({ ok: false, error: '이미 끝낸 일입니다' });
    render(summary());
    fireEvent.click(screen.getByRole('checkbox', { name: '장보기 끝내기' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('이미 끝낸 일입니다'));
    expect(screen.getByText('장보기').closest('.todo-item')).not.toHaveClass('is-checked');
  });

  it('keeps a failed row visible and checkable after the dwell would have ended', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    actions.completeTodo.mockResolvedValueOnce({ ok: false, error: '연결이 끊겼습니다' });
    render(summary());
    fireEvent.click(screen.getByRole('checkbox', { name: '장보기 끝내기' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('연결이 끊겼습니다'));
    act(() => {
      vi.advanceTimersByTime(CHECK_DWELL_MS + COLLAPSE_MS + 50);
    });
    const row = screen.getByText('장보기').closest('.todo-item') as HTMLElement;
    expect(row).not.toHaveClass('is-checked');
    expect(row).not.toHaveClass('is-leaving');
    // 다시 누를 수 있다
    fireEvent.click(screen.getByRole('checkbox', { name: '장보기 끝내기' }));
    expect(actions.completeTodo).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^장보기 끝/));
  });

  it('plays the dwell and collapse in place even when the server drops the row first', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const g = openList();
    const { rerender } = render(summary(g));
    fireEvent.click(screen.getByRole('checkbox', { name: '분리수거 끝내기' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^분리수거 끝/));
    // 600ms 전에 새 목록이 왔다 - 끝낸 줄이 빠져 있다
    rerender(summary(g.filter((t) => t.id !== 2)));
    expect(titles().slice(0, 3)).toEqual(['세탁소', '분리수거', '관리비 이체']);
    const row = screen.getByText('분리수거').closest('.todo-item') as HTMLElement;
    expect(row).toHaveClass('is-checked');
    act(() => {
      vi.advanceTimersByTime(CHECK_DWELL_MS);
    });
    expect(row).toHaveClass('is-leaving');
    act(() => {
      vi.advanceTimersByTime(COLLAPSE_MS);
    });
    expect(screen.queryByText('분리수거')).toBeNull();
    expect(titles()).toHaveLength(5);
  });

  it('brings a row the server already dropped back at once on undo', async () => {
    let reopened: (v: unknown) => void = () => {};
    actions.reopenTodo.mockReturnValueOnce(new Promise((r) => (reopened = r)));
    const g = openList();
    const { rerender } = render(summary(g));
    fireEvent.click(screen.getByRole('checkbox', { name: '분리수거 끝내기' }));
    await screen.findByRole('button', { name: '되돌리기' });
    rerender(summary(g.filter((t) => t.id !== 2)));
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    const row = screen.getByText('분리수거').closest('.todo-item') as HTMLElement;
    expect(row).not.toHaveClass('is-checked');
    // 서버가 다시 열고 새 목록을 주면 사본을 놓는다
    rerender(summary(g));
    await act(async () => reopened(ok(prev)));
    expect(screen.getAllByText('분리수거')).toHaveLength(1);
  });

  it('says 이미 끝난 일 without an undo when the other person finished it first', async () => {
    actions.completeTodo.mockResolvedValueOnce(ok({ alreadyDone: true }));
    render(summary());
    fireEvent.click(screen.getByRole('checkbox', { name: '관리비 이체 끝내기' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('이미 끝난 일'));
    expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull();
  });

  it('opens the edit sheet from the row and flashes a newly arrived row, pulled into view', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { rerender } = render(summary());
    fireEvent.click(screen.getByText('책장 정리'));
    expect(screen.getByRole('dialog', { name: '할 일 고치기' })).toBeInTheDocument();
    rerender(summary([...openList(), todo({ id: 9, title: '빨래 개기' })]));
    expect(document.querySelectorAll('.todo-item.is-flash')).toHaveLength(1);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });
    expect(scroll.mock.contexts[0]).toBe(document.querySelector('.todo-item.is-flash'));
  });
});

describe('TodoDoneScreen', () => {
  const done = [
    todo({
      id: 11,
      title: '분리수거',
      done_at: '2026-11-28 00:12:00',
      done_by: 'you',
    }),
    todo({ id: 12, title: '우유 사기', done_at: '2026-11-27 23:40:00', done_by: 'me' }),
    todo({ id: 13, title: '관리비 이체', done_at: '2026-11-27 12:40:00', done_by: 'me' }),
    todo({ id: 14, title: '병원 예약', done_at: '2026-11-20 01:20:00', done_by: 'me' }),
  ];
  const doneScreen = (list = done, more: string | null = null) => (
    <ToastProvider>
      <QuickProvider>
        <TodoProvider data={ctx}>
          <TodoDoneScreen
            done={list}
            stats={
              list.length ? { total: 3, byMember: { me: 2, you: 1 } } : { total: 0, byMember: {} }
            }
            members={members}
            me="me"
            today="2026-11-28"
            more={more}
          />
        </TodoProvider>
      </QuickProvider>
    </ToastProvider>
  );

  it('sums this week by person and groups by finished day in KST', () => {
    render(doneScreen(done, '/todo/done?more=1'));
    expect(document.querySelector('.todo-week')).toHaveTextContent(
      '이번 주 3개 끝냄 · 나 2 · 나래 1',
    );
    const heads = [...document.querySelectorAll('.ui-section-head h2')].map((h) => h.textContent);
    expect(heads).toEqual(['오늘', '어제', '11월 20일 (금)']);
    const sub = (t: string) =>
      screen.getByText(t).closest('.todo-item')?.querySelector('.todo-item-sub')?.textContent;
    expect(sub('분리수거')).toBe('나래가 끝냄 · 09:12');
    expect(sub('우유 사기')).toBe('내가 끝냄 · 08:40');
    expect(screen.getByRole('link', { name: '더 보기' })).toHaveAttribute(
      'href',
      '/todo/done?more=1',
    );
  });

  it('reopens from the filled circle with an undo that finishes it again', async () => {
    render(doneScreen());
    fireEvent.click(screen.getByRole('checkbox', { name: '우유 사기 다시 열기' }));
    expect(screen.queryByText('우유 사기')).toBeNull();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('다시 열었습니다'));
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await waitFor(() =>
      expect(actions.recompleteTodo).toHaveBeenCalledWith(12, {
        doneAt: prev.prevDoneAt,
        doneBy: prev.prevDoneBy,
      }),
    );
    expect(actions.completeTodo).not.toHaveBeenCalled();
    expect(screen.getByText('우유 사기')).toBeInTheDocument();
  });

  it('handles a failed reopen and a failed undo', async () => {
    actions.reopenTodo.mockResolvedValueOnce({ ok: false, error: '못 엶' });
    const r = render(doneScreen());
    fireEvent.click(screen.getByRole('checkbox', { name: '병원 예약 다시 열기' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('못 엶'));
    expect(screen.getByText('병원 예약')).toBeInTheDocument();
    r.unmount();
    actions.recompleteTodo.mockResolvedValueOnce({ ok: false, error: '못 끝냄' });
    render(doneScreen());
    fireEvent.click(screen.getByRole('checkbox', { name: '병원 예약 다시 열기' }));
    fireEvent.click(await screen.findByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('못 끝냄'));
  });

  it('opens the edit sheet with 다시 열기 and shows the empty state', () => {
    const { unmount } = render(doneScreen());
    fireEvent.click(screen.getByText('관리비 이체'));
    expect(screen.getByRole('button', { name: '다시 열기' })).toBeInTheDocument();
    unmount();
    render(doneScreen([]));
    expect(screen.getByText('아직 끝낸 일이 없습니다')).toBeInTheDocument();
    expect(document.querySelector('.todo-week')).toBeNull();
  });
});

describe('PersonDot', () => {
  it('splits the dot for shared items', () => {
    const { container } = render(<PersonDot id={null} members={members} />);
    expect((container.firstChild as HTMLElement).style.background).toContain('linear-gradient');
  });

  it('falls back to default colors without members', () => {
    const { container } = render(<PersonDot id={null} members={[]} />);
    expect((container.firstChild as HTMLElement).style.background).toContain('linear-gradient');
  });
});
