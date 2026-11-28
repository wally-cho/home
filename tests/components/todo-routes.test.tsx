import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { ReactElement } from 'react';

const m = vi.hoisted(() => ({
  user: 'me' as string | null,
  getOpenTodos: vi.fn(),
  getDoneTodos: vi.fn(),
  doneStats: vi.fn(),
  getMembersCached: vi.fn(),
}));
vi.mock('@/auth', () => ({ currentUser: async () => m.user }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/todo', async () => {
  // groupTodos는 진짜를 쓴다(server-only를 피해서 순수 함수만 다시 만든다)
  return {
    getOpenTodos: m.getOpenTodos,
    getDoneTodos: m.getDoneTodos,
    doneStats: m.doneStats,
    groupTodos: (open: { due_on: string | null }[], t: string) => ({
      overdue: open.filter((x) => x.due_on && x.due_on < t),
      today: open.filter((x) => x.due_on === t),
      week: [],
      later: [],
      someday: open.filter((x) => !x.due_on),
    }),
  };
});
vi.mock('@/lib/members', () => ({ getMembersCached: m.getMembersCached }));
vi.mock('@/lib/month', async (orig) => ({
  ...(await orig<typeof import('@/lib/month')>()),
  today: () => ({ y: 2026, m: 11, d: 28, ymd: '2026-11-28', ym: '2026-11' }),
}));

import TodoPage from '@/app/todo/page';
import TodoDonePage from '@/app/todo/done/page';
import TodoLayout from '@/app/todo/layout';
import TodoLoading from '@/app/todo/loading';
import TodoDoneLoading from '@/app/todo/done/loading';
import TodoError from '@/app/todo/error';
import { TodoHost, loadTodoData } from '@/components/todo/TodoHostServer';
import { TodoProvider } from '@/components/todo/TodoHost';
import { QUICK_HOSTS } from '@/components/platform/quick-hosts';
import { render, screen } from '@testing-library/react';

type Props = Record<string, unknown>;
const props = (el: unknown) => (el as ReactElement<Props>).props;

const row = (id: number, due: string | null) => ({ id, title: `t${id}`, due_on: due });

beforeEach(() => {
  m.user = 'me';
  m.getOpenTodos
    .mockReset()
    .mockResolvedValue([row(1, '2026-11-26'), row(2, '2026-11-28'), row(3, null)]);
  m.getDoneTodos.mockReset().mockResolvedValue({ rows: [row(9, null)], hasMore: false });
  m.doneStats.mockReset().mockResolvedValue({ total: 3, byMember: { me: 2, you: 1 } });
  m.getMembersCached.mockReset().mockResolvedValue([
    { kakao_id: 'me', name: '가람', hue: 0, sort_order: 10 },
    { kakao_id: 'you', name: '나래', hue: 1, sort_order: 20 },
  ]);
});

describe('/todo', () => {
  it('turns away users who are not allowed', async () => {
    m.user = null;
    await expect(TodoPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      'REDIRECT /login',
    );
    await expect(TodoDonePage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      'REDIRECT /login',
    );
  });

  it('groups open todos for today and passes members without sort order', async () => {
    const p = props(await TodoPage({ searchParams: Promise.resolve({}) }));
    expect(p.me).toBe('me');
    expect(p.today).toBe('2026-11-28');
    expect(p.who).toBeNull();
    expect((p.groups as { overdue: unknown[] }).overdue).toHaveLength(1);
    expect(p.members).toEqual([
      { kakao_id: 'me', name: '가람', hue: 0 },
      { kakao_id: 'you', name: '나래', hue: 1 },
    ]);
  });

  it('resolves the ?who= alias without a Kakao ID and drops anything else', async () => {
    for (const [who, want] of [
      ['me', 'me'],
      ['together', 'both'],
      ['partner', 'you'],
      // 회원번호를 주소에 직접 넣어도 받지 않는다
      ['you', null],
      ['both', null],
      ['stranger', null],
    ]) {
      const p = props(await TodoPage({ searchParams: Promise.resolve({ who: who as string }) }));
      expect(p.who).toBe(want);
    }
  });
});

describe('/todo/done', () => {
  it('reads the last 60 days plus older pages, the week stats, and offers more', async () => {
    const p = props(await TodoDonePage({ searchParams: Promise.resolve({}) }));
    expect(m.getDoneTodos).toHaveBeenCalledWith('2026-11-28', 0);
    expect(m.doneStats).toHaveBeenCalledWith('2026-11-28');
    expect(p.stats).toEqual({ total: 3, byMember: { me: 2, you: 1 } });
    expect(p.more).toBeNull();
    m.getDoneTodos.mockResolvedValue({ rows: [], hasMore: true });
    const q = props(await TodoDonePage({ searchParams: Promise.resolve({ more: '2' }) }));
    expect(m.getDoneTodos).toHaveBeenLastCalledWith('2026-11-28', 2);
    expect(q.more).toBe('/todo/done?more=3');
  });

  it('treats a bad ?more= as the first page', async () => {
    await TodoDonePage({ searchParams: Promise.resolve({ more: '-4' }) });
    expect(m.getDoneTodos).toHaveBeenLastCalledWith('2026-11-28', 0);
    await TodoDonePage({ searchParams: Promise.resolve({ more: 'abc' }) });
    expect(m.getDoneTodos).toHaveBeenLastCalledWith('2026-11-28', 0);
  });
});

describe('todo area shell pieces', () => {
  it('renders the shared area layout with its slug', () => {
    expect(props(TodoLayout({ children: null })).slug).toBe('todo');
  });

  it('has skeletons and an error screen', () => {
    for (const L of [TodoLoading, TodoDoneLoading]) {
      const r = render(<L />);
      expect(screen.getByLabelText('불러오는 중')).toBeInTheDocument();
      r.unmount();
    }
    render(<TodoError error={new Error('x')} retry={() => {}} />);
    expect(screen.getByText('불러오지 못했습니다')).toBeInTheDocument();
  });

  it('registers the sheet host for the todo quick action and feeds it members, me and open titles', async () => {
    expect(QUICK_HOSTS.todo).toBe(TodoHost);
    const el = TodoHost({ children: 'x' }) as ReactElement<Props>;
    expect(el.type).toBe(TodoProvider);
    expect(await el.props.data).toEqual({
      members: [
        { kakao_id: 'me', name: '가람', hue: 0 },
        { kakao_id: 'you', name: '나래', hue: 1 },
      ],
      me: 'me',
      open: [
        { title: 't1', due_on: '2026-11-26', repeat_rule: undefined },
        { title: 't2', due_on: '2026-11-28', repeat_rule: undefined },
        { title: 't3', due_on: null, repeat_rule: undefined },
      ],
    });
  });

  it('resolves to null when members cannot be read', async () => {
    m.getMembersCached.mockRejectedValue(new Error('db'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await loadTodoData()).toBeNull();
  });
});
