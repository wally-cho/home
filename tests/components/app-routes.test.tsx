import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';

const m = vi.hoisted(() => ({
  user: 'u1' as string | null,
  session: null as null | { user?: { kakaoId?: string; name?: string } },
  cookie: undefined as string | undefined,
  signIn: vi.fn(),
  getPlan: vi.fn(),
  getEntries: vi.fn(),
  getVisibleCategories: vi.fn(),
  getMethods: vi.fn(),
  categoryOrder: vi.fn(),
  usageByCategory: vi.fn(),
  spentUntil: vi.fn(),
  getEntryContext: vi.fn(),
  getVisibleAreas: vi.fn(),
  getAreaPrefs: vi.fn(),
  getHubCard: vi.fn(),
  getUpcoming: vi.fn(),
  getNotifyState: vi.fn(),
}));

vi.mock('@/auth', () => ({
  currentUser: async () => m.user,
  auth: async () => m.session,
  signOut: vi.fn(),
  signIn: m.signIn,
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (m.cookie ? { value: m.cookie } : undefined) }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  usePathname: () => '/wallet/settings',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/plan', async (orig) => ({
  ...(await orig<typeof import('@/lib/plan')>()),
  getPlan: m.getPlan,
  getUpcoming: m.getUpcoming,
}));
vi.mock('@/lib/entries', async (orig) => ({
  ...(await orig<typeof import('@/lib/entries')>()),
  getEntries: m.getEntries,
  categoryOrder: m.categoryOrder,
  usageByCategory: m.usageByCategory,
  spentUntil: m.spentUntil,
  getEntryContext: m.getEntryContext,
}));
vi.mock('@/lib/area-prefs', async (orig) => ({
  ...(await orig<typeof import('@/lib/area-prefs')>()),
  getVisibleAreas: m.getVisibleAreas,
  getAreaPrefs: m.getAreaPrefs,
}));
vi.mock('@/lib/hub', () => ({ getHubCard: m.getHubCard }));
vi.mock('@/lib/members', () => ({
  getMembersCached: async () => [{ kakao_id: 'u1', name: '가람', hue: 0, sort_order: 10 }],
}));
vi.mock('@/lib/actions', () => ({ saveAreaPref: vi.fn(), signOut: vi.fn() }));
vi.mock('@/lib/notify/state', () => ({ getNotifyState: m.getNotifyState }));
vi.mock('@/lib/categories', () => ({
  getVisibleCategories: m.getVisibleCategories,
  getMethods: m.getMethods,
}));
vi.mock('@/lib/month', async (orig) => {
  const real = await orig<typeof import('@/lib/month')>();
  return {
    ...real,
    today: () => ({ y: 2026, m: 11, d: 28, ymd: '2026-11-28', ym: '2026-11' }),
    // pickYm은 같은 모듈 안의 진짜 today()를 부르므로 위의 목이 닿지 않는다. 고정한 오늘로 떨어지게 한다
    pickYm: (param: string | undefined, cookie: string | undefined) =>
      real.pickYm(param, real.isYm(cookie) ? cookie : '2026-11'),
  };
});

import WalletLayout from '@/app/wallet/layout';
import ScheduleLayout from '@/app/schedule/layout';
import HomePage from '@/app/wallet/page';
import HubPage from '@/app/page';
import ServiceSettingsPage from '@/app/settings/page';
import SettingsLoading from '@/app/settings/loading';
import manifest from '@/app/manifest';
import { AreaLayout, visibleSlugs } from '@/components/shell/AreaLayout';
import { WalletEntryHost, loadEntryData } from '@/components/wallet/EntryHostServer';
import { EntryProvider } from '@/components/EntryHost';
import { QUICK_HOSTS, withQuickHosts } from '@/components/platform/quick-hosts';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { ServiceSettings } from '@/components/platform/ServiceSettings';
import { Hub } from '@/components/platform/Hub';
import { SCHEDULE, WALLET } from '@/lib/areas';
import LoginPage from '@/app/login/page';
import WalletError from '@/app/wallet/error';
import RootError from '@/app/error';
import GlobalError from '@/app/global-error';
import ScheduleError from '@/app/schedule/error';
import WalletLoading from '@/app/wallet/loading';
import LogLoading from '@/app/wallet/log/loading';
import PlanLoading from '@/app/wallet/plan/loading';
import LoansLoading from '@/app/wallet/loans/loading';
import WalletSettingsLoading from '@/app/wallet/settings/loading';
import ScheduleLoading from '@/app/schedule/loading';
import ScheduleSettingsLoading from '@/app/schedule/settings/loading';
import type { PlanGroup } from '@/lib/types';

const groups: PlanGroup[] = [
  {
    id: 1,
    kind: 'expense',
    name: '생활비 유동',
    method: '체크',
    methodId: 7,
    isVariable: true,
    rail: 'var',
    sum: 600_000,
    items: [],
  },
  {
    id: 2,
    kind: 'expense',
    name: '고정',
    method: '신용',
    methodId: 8,
    isVariable: false,
    rail: 'fixed',
    sum: 14_000,
    items: [
      {
        id: 5,
        name: '스트리밍',
        amount: 14_000,
        regularAmount: 14_000,
        baseAmount: 14_000,
        overridden: false,
        skipped: false,
        payDay: 29,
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

const entry = (id: number, day: string, amount: number) => ({
  id,
  amount,
  occurred_on: `2026-11-${day}`,
  memo: null,
  category_id: 1,
  category_name: '식비',
  method_id: null,
  method_name: null,
  category_hue: 0,
});

beforeEach(() => {
  m.user = 'u1';
  m.session = null;
  m.getNotifyState.mockResolvedValue({ canSend: false, publicKey: null, prefs: [], devices: 0 });
  m.cookie = undefined;
  m.getPlan.mockResolvedValue(groups);
  m.getEntries.mockResolvedValue([
    entry(5, '28', 1000),
    entry(4, '27', 2000),
    entry(3, '25', 3000),
    entry(2, '24', 4000),
  ]);
  m.getVisibleCategories.mockResolvedValue([
    { id: 1, name: '식비', sort_order: 1, hue: 0, is_fallback: 0, hidden_at: null },
  ]);
  m.getMethods.mockResolvedValue([{ id: 7, name: '체크', sort_order: 1 }]);
  m.categoryOrder.mockResolvedValue([1]);
  m.usageByCategory.mockResolvedValue(
    new Map([
      [1, 100_000],
      [2, 50_000],
    ]),
  );
  m.spentUntil.mockResolvedValue(7000);
  m.getUpcoming
    .mockReset()
    .mockResolvedValue([
      { itemId: 5, ymd: '2026-11-29', name: '스트리밍', method: '신용', amount: 14_000 },
    ]);
  m.getEntryContext.mockResolvedValue({
    categories: [{ id: 1, name: '식비', sort_order: 1, hue: 0, is_fallback: 0, hidden_at: null }],
    methods: [{ id: 7, name: '체크', sort_order: 1 }],
    order: [1],
    usage: { 1: 150_000 },
    memos: { 1: ['점심'] },
    defaultMethodId: 7,
    budget: 600_000,
    spent: 150_000,
    budgetLeft: 450_000,
  });
  m.getVisibleAreas.mockResolvedValue([WALLET, SCHEDULE]);
  m.getAreaPrefs.mockResolvedValue([{ slug: 'schedule', sort_order: 0, hidden: 1 }]);
  m.getHubCard.mockResolvedValue({
    headline: '남은 생활비 18.4만',
    tone: 'ok',
    lines: ['오늘 기록 없음'],
  });
});

type Props = Record<string, unknown>;
const propsOf = (el: unknown) => (el as ReactElement<Props>).props;

describe('area layouts', () => {
  it('render the shared AreaLayout with their slug and a title', () => {
    expect(propsOf(WalletLayout({ children: null })).slug).toBe('wallet');
    expect(propsOf(ScheduleLayout({ children: null })).slug).toBe('schedule');
  });

  it('turns away users who are not on the allow list', async () => {
    m.user = null;
    await expect(AreaLayout({ slug: 'wallet', children: null })).rejects.toThrow('REDIRECT /login');
  });

  it('refuses a slug that is not in the table', async () => {
    await expect(AreaLayout({ slug: 'nope', children: null })).rejects.toThrow('표에 없는 영역');
  });

  it('wraps the wallet in its entry sheet host for the cookie month', async () => {
    m.cookie = '2026-10';
    m.getVisibleAreas.mockResolvedValue([SCHEDULE, WALLET]);
    const el = await AreaLayout({ slug: 'wallet', children: <p>child</p> });
    const shell = propsOf(propsOf(el).children);
    expect(shell.areaSlug).toBe('wallet');
    expect(shell.initialYm).toBe('2026-10');
    expect(shell.todayYm).toBe('2026-11');
    expect(shell.areas).toEqual(['schedule', 'wallet']);
    const host = shell.children as ReactElement<Props>;
    expect(host.type).toBe(WalletEntryHost);
    expect(host.props.ym).toBe('2026-10');
  });

  it('gives the schedule shell no quick host', async () => {
    const el = await AreaLayout({ slug: 'schedule', children: <p>child</p> });
    const shell = propsOf(propsOf(el).children);
    expect((shell.children as ReactElement).type).toBe('p');
  });

  it('falls back to the table order when the area order cannot be read', async () => {
    m.getVisibleAreas.mockRejectedValue(new Error('no table'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await visibleSlugs()).toEqual(['wallet', 'todo', 'schedule', 'reading']);
  });
});

describe('entry sheet host', () => {
  it('hands the sheet a promise so children render without waiting', async () => {
    const el = WalletEntryHost({ ym: '2026-10', children: 'x' }) as ReactElement<Props>;
    expect(el.type).toBe(EntryProvider);
    expect(el.props.children).toBe('x');
    expect(await el.props.data).toEqual({
      categories: [expect.objectContaining({ id: 1 })],
      methods: [{ id: 7, name: '체크' }],
      order: [1],
      defaultMethodId: 7,
      memos: { 1: ['점심'] },
      budget: { ym: '2026-10', left: 450_000 },
    });
    expect(m.getEntryContext).toHaveBeenCalledWith('2026-10');
  });

  it('defaults to this month', async () => {
    await (WalletEntryHost({ children: 'x' }) as ReactElement<Props>).props.data;
    expect(m.getEntryContext).toHaveBeenCalledWith('2026-11');
  });

  it('resolves to null instead of throwing when the material cannot be read', async () => {
    m.getEntryContext.mockRejectedValue(new Error('db down'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await loadEntryData('2026-11')).toBeNull();
  });

  it('nests registered hosts and skips unknown keys', () => {
    expect(QUICK_HOSTS.entry).toBe(WalletEntryHost);
    const el = withQuickHosts(['nope', 'entry'], <p />, '2026-11') as ReactElement<Props>;
    expect(el.type).toBe(WalletEntryHost);
    expect(el.props.ym).toBe('2026-11');
    expect(withQuickHosts([], 'x') as string).toBe('x');
  });
});

describe('hub page', () => {
  it('redirects without a user', async () => {
    m.user = null;
    await expect(HubPage()).rejects.toThrow('REDIRECT /login');
  });

  it('shows visible areas inside the platform shell with the quick sheets mounted', async () => {
    const el = await HubPage();
    expect((el as ReactElement).type).toBe(PlatformShell);
    const host = propsOf(el).children as ReactElement<Props>;
    expect(host.type).toBe(WalletEntryHost);
    const hub = host.props.children as ReactElement<Props>;
    expect(hub.type).toBe(Hub);
    expect(hub.props.areas).toEqual([WALLET, SCHEDULE]);
  });

  it('falls back to every area when the order cannot be read', async () => {
    m.getVisibleAreas.mockRejectedValue(new Error('x'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const el = await HubPage();
    // 빠른 실행 시트 호스트(기록·할 일)를 지나 허브까지 내려간다
    let node = propsOf(el).children as ReactElement<Props>;
    while (node.type !== Hub) node = node.props.children as ReactElement<Props>;
    expect((node.props.areas as unknown[]).length).toBe(4);
  });
});

describe('service settings page', () => {
  it('redirects without a user', async () => {
    m.user = null;
    await expect(ServiceSettingsPage()).rejects.toThrow('REDIRECT /login');
  });

  it('passes the stored order with hidden areas and the account name', async () => {
    m.session = { user: { name: '가람' } };
    vi.stubEnv('APP_VERSION', 'v817ef01');
    const el = await ServiceSettingsPage();
    const settings = propsOf(el).children as ReactElement<Props>;
    expect(settings.type).toBe(ServiceSettings);
    expect(settings.props.areas).toEqual([
      { slug: 'schedule', hidden: true },
      { slug: 'wallet', hidden: false },
      { slug: 'todo', hidden: false },
      // 순서에 없는 영역은 표 순서로 뒤에 보이게 붙는다
      { slug: 'reading', hidden: false },
    ]);
    // 보는 사람의 알림 설정(공개키 포함)을 서버가 읽어 넘긴다
    expect(m.getNotifyState).toHaveBeenCalledWith('u1');
    expect(settings.props.notify).toEqual({ canSend: false, publicKey: null, prefs: [], devices: 0 });
    expect(settings.props.members).toEqual([{ kakao_id: 'u1', name: '가람', hue: 0 }]);
    expect(settings.props.me).toBe('u1');
    expect(settings.props.userName).toBe('가람');
    expect(settings.props.version).toBe('v817ef01');
    vi.unstubAllEnvs();
  });

  it('still opens with notify null when the notify state cannot be read', async () => {
    m.getNotifyState.mockRejectedValueOnce(new Error('DB 끊김'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const settings = propsOf(await ServiceSettingsPage()).children as ReactElement<Props>;
    expect(settings.type).toBe(ServiceSettings);
    expect(settings.props.notify).toBeNull();
    expect(settings.props.areas).toEqual(expect.arrayContaining([{ slug: 'wallet', hidden: false }]));
    expect(settings.props.members).toEqual([{ kakao_id: 'u1', name: '가람', hue: 0 }]);
    expect(warn).toHaveBeenCalledWith('[settings] 알림 설정을 읽지 못했습니다', expect.any(Error));
    warn.mockRestore();
  });

  it('has no name or version when unknown', async () => {
    const settings = propsOf(await ServiceSettingsPage()).children as ReactElement<Props>;
    expect(settings.props.userName).toBeNull();
    expect(settings.props.version).toBeNull();
  });
});

describe('manifest', () => {
  it('starts at the hub as a standalone app named home', () => {
    expect(manifest()).toMatchObject({ name: 'home', start_url: '/', display: 'standalone' });
  });
});

describe('wallet home page', () => {
  it('redirects without a user', async () => {
    m.user = null;
    await expect(HomePage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      'REDIRECT /login',
    );
  });

  it('passes the latest five entries, last month to date and upcoming payments', async () => {
    const el = await HomePage({ searchParams: Promise.resolve({}) });
    const p = propsOf(el);
    expect(p.ym).toBe('2026-11');
    expect(p.budget).toBe(600_000);
    expect(p.spent).toBe(10_000);
    expect(p.lastMonthSame).toBe(7000);
    expect(m.spentUntil).toHaveBeenCalledWith('2026-10', 28);
    // 날짜와 상관없이 마지막 다섯 줄. 이번 달이 넷뿐이라 지난달 끝에서 채운다
    expect((p.recent as { id: number }[]).map((e) => e.id)).toEqual([5, 4, 3, 2, 5]);
    expect(m.getEntries).toHaveBeenCalledWith('2026-10');
    expect(p.dayTotals).toMatchObject({ '2026-11-28': { sum: 2000, n: 2 } });
    // 달을 넘는 7일 안 결제
    expect(m.getUpcoming).toHaveBeenCalledWith('2026-11-28', 7);
    expect(p.upcoming).toEqual([expect.objectContaining({ ymd: '2026-11-29', name: '스트리밍' })]);
    expect(propsOf(p.chart).lastDay).toBe(28);
  });

  it('drops upcoming payments and draws to the last day for a past month', async () => {
    const p = propsOf(await HomePage({ searchParams: Promise.resolve({ m: '2026-09' }) }));
    expect(p.ym).toBe('2026-09');
    expect(p.upcoming).toEqual([]);
    expect(m.getUpcoming).not.toHaveBeenCalled();
    expect(p.lastMonthSame).toBe(0);
    // 다른 달이면 그 달의 마지막 다섯 줄만(지난달로 채우지 않는다)
    expect((p.recent as { id: number }[]).map((e) => e.id)).toEqual([5, 4, 3, 2]);
    expect(m.getEntries).not.toHaveBeenCalledWith('2026-08');
    expect(propsOf(p.chart).lastDay).toBe(30);
  });

  it('fills from last month early in the month', async () => {
    const mod = await import('@/lib/month');
    const spy = vi
      .spyOn(mod, 'today')
      .mockReturnValue({ y: 2026, m: 12, d: 1, ymd: '2026-12-01', ym: '2026-12' });
    m.getEntries.mockImplementation(async (ym: string) =>
      ym === '2026-11' ? [entry(9, '30', 500), entry(8, '29', 700)] : [],
    );
    const p = propsOf(await HomePage({ searchParams: Promise.resolve({ m: '2026-12' }) }));
    expect((p.recent as { id: number }[]).map((e) => e.id)).toEqual([9, 8]);
    expect(m.getEntries).toHaveBeenCalledWith('2026-11');
    spy.mockRestore();
  });

  it('draws no curve for a future month (cookie month)', async () => {
    m.cookie = '2027-01';
    const p = propsOf(await HomePage({ searchParams: Promise.resolve({}) }));
    expect(p.ym).toBe('2027-01');
    expect(propsOf(p.chart).lastDay).toBe(0);
  });
});

describe('login page', () => {
  it('sends a signed-in user home', async () => {
    m.session = { user: { kakaoId: '1' } };
    await expect(LoginPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('REDIRECT /');
  });

  it('shows the wordmark and the kakao button, with an error when refused', async () => {
    const { rerender } = render(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    expect(screen.getByText('둘이 쓰는 집 살림')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '카카오로 시작하기' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    rerender(await LoginPage({ searchParams: Promise.resolve({ error: 'AccessDenied' }) }));
    expect(screen.getByRole('alert')).toHaveTextContent('허용된 계정이 아닙니다');
  });

  it('starts the kakao sign-in from the form action', async () => {
    const el = await LoginPage({ searchParams: Promise.resolve({}) });
    // <main> > [mark, foot] > foot.children[1] = <form action>
    const foot = (propsOf(el).children as ReactElement<Props>[])[1];
    const form = (propsOf(foot).children as unknown[])[1];
    await (propsOf(form).action as () => Promise<void>)();
    expect(m.signIn).toHaveBeenCalledWith('kakao', { redirectTo: '/' });
  });
});

describe('route fallbacks', () => {
  it('renders error screens that re-fetch with retry and log the error', () => {
    const retry = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const err = new Error('x');
    for (const E of [WalletError, ScheduleError, RootError]) {
      const { unmount } = render(<E error={err} retry={retry} />);
      screen.getByRole('button', { name: '다시 시도' }).click();
      unmount();
    }
    expect(retry).toHaveBeenCalledTimes(3);
    expect(log).toHaveBeenCalledWith(err);
  });

  it('draws its own document when the root layout fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const el = GlobalError({ error: new Error('x'), retry: vi.fn() }) as ReactElement<Props>;
    expect(el.type).toBe('html');
    expect(propsOf(el).lang).toBe('ko');
  });

  it('renders a skeleton for every tab', () => {
    for (const L of [WalletLoading, LogLoading, PlanLoading, LoansLoading, ScheduleLoading]) {
      const { unmount } = render(<L />);
      expect(screen.getByLabelText('불러오는 중')).toBeInTheDocument();
      unmount();
    }
  });

  it('keeps the settings bar on settings skeletons', () => {
    const { unmount } = render(<WalletSettingsLoading />);
    expect(screen.getByRole('heading', { name: '가계부 설정' })).toBeInTheDocument();
    unmount();
    render(<ScheduleSettingsLoading />);
    expect(screen.getByRole('heading', { name: '일정 설정' })).toBeInTheDocument();
  });

  it('keeps the settings bar on the service settings skeleton', () => {
    render(<SettingsLoading />);
    expect(screen.getByRole('heading', { name: '서비스 설정' })).toBeInTheDocument();
  });
});
