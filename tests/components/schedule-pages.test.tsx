import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const m = vi.hoisted(() => ({
  user: 'u1' as string | null,
  cookie: undefined as string | undefined,
  /** 이름으로 고른 쿠키. 없으면 `cookie`를 어느 이름에나 준다 */
  jar: {} as Record<string, string>,
  getSources: vi.fn(),
  getEvents: vi.fn(),
  needsSync: vi.fn(),
  syncAll: vi.fn(),
  getCategories: vi.fn(),
  getMethods: vi.fn(),
  getGroupMethods: vi.fn(),
}));

vi.mock('@/auth', () => ({ currentUser: async () => m.user }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = m.jar[name] ?? m.cookie;
      return value ? { value } : undefined;
    },
  }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/calendar', async (orig) => ({
  ...(await orig<typeof import('@/lib/calendar')>()),
  getSources: m.getSources,
  getEvents: m.getEvents,
  needsSync: m.needsSync,
  syncAll: m.syncAll,
}));
vi.mock('@/lib/categories', () => ({ getCategories: m.getCategories, getMethods: m.getMethods }));
vi.mock('@/lib/plan', () => ({ getGroupMethods: m.getGroupMethods }));
vi.mock('@/lib/month', async (orig) => {
  const real = await orig<typeof import('@/lib/month')>();
  return { ...real, today: () => ({ y: 2026, m: 11, d: 28, ymd: '2026-11-28', ym: '2026-11' }) };
});

import SchedulePage from '@/app/schedule/page';
import ScheduleListPage from '@/app/schedule/list/page';
import ScheduleSettingsPage from '@/app/schedule/settings/page';
import WalletSettingsPage from '@/app/wallet/settings/page';
import { ScheduleScreen } from '@/components/ScheduleScreen';
import { ScheduleSettingsScreen } from '@/components/ScheduleSettingsScreen';
import { SettingsScreen } from '@/components/SettingsScreen';

const sp = (v: Record<string, string> = {}) => Promise.resolve(v);
const ev = {
  id: 1,
  source_id: 1,
  owner: '가람',
  color: '#5b8def',
  title: '치과',
  starts_on: '2026-11-27',
  ends_on: '2026-11-28',
  starts_at: null,
  ends_at: null,
  location: null,
};

beforeEach(() => {
  m.user = 'u1';
  m.cookie = undefined;
  m.jar = {};
  for (const f of [m.getSources, m.getEvents, m.needsSync, m.syncAll]) f.mockReset();
  m.getSources.mockResolvedValue([{ id: 1 }]);
  m.getEvents.mockResolvedValue([ev]);
});

describe('/schedule', () => {
  it('sends strangers to login', async () => {
    m.user = null;
    await expect(SchedulePage({ searchParams: sp() })).rejects.toThrow('REDIRECT /login');
  });

  it('renders cached events directly when no sync is due', async () => {
    m.needsSync.mockReturnValue(false);
    const el = (await SchedulePage({ searchParams: sp({ m: '2026-11' }) })) as ReactElement<{
      ym: string;
      byDay: Record<number, unknown[]>;
    }>;
    expect(el.type).toBe(ScheduleScreen);
    expect(el.props.ym).toBe('2026-11');
    expect(Object.keys(el.props.byDay)).toEqual(['27', '28']);
    expect(m.needsSync).toHaveBeenCalledWith([{ id: 1 }], '2026');
    expect(m.syncAll).not.toHaveBeenCalled();
  });

  it('shows the cached screen while syncing, then the fresh one', async () => {
    m.cookie = '2027-03';
    m.needsSync.mockReturnValue(true);
    const el = (await SchedulePage({ searchParams: sp() })) as ReactElement<{
      fallback: ReactElement<{ syncing?: boolean; ym: string }>;
      children: ReactElement<Record<string, unknown>>;
    }>;
    expect(el.props.fallback.type).toBe(ScheduleScreen);
    expect(el.props.fallback.props.syncing).toBe(true);
    expect(el.props.fallback.props.ym).toBe('2027-03');
    expect(m.syncAll).not.toHaveBeenCalled();

    m.getSources.mockResolvedValue([{ id: 1, fresh: true }]);
    const child = el.props.children;
    const done = await (
      child.type as (p: unknown) => Promise<
        ReactElement<{
          sources: unknown[];
          syncing?: boolean;
        }>
      >
    )(child.props);
    expect(m.syncAll).toHaveBeenCalledWith([{ id: 1 }], '2027');
    expect(done.type).toBe(ScheduleScreen);
    expect(done.props.sources).toEqual([{ id: 1, fresh: true }]);
    expect(done.props.syncing).toBeUndefined();
  });
});

describe('/schedule birthday filter', () => {
  it('passes the device cookie to the screen and the synced screen', async () => {
    m.jar = { sbh: '1' };
    m.needsSync.mockReturnValue(false);
    let el = (await SchedulePage({ searchParams: sp() })) as ReactElement<{
      hideBirthdays: boolean;
    }>;
    expect(el.props.hideBirthdays).toBe(true);

    m.needsSync.mockReturnValue(true);
    const wrap = (await SchedulePage({ searchParams: sp() })) as ReactElement<{
      fallback: ReactElement<{ hideBirthdays: boolean }>;
      children: ReactElement<Record<string, unknown>>;
    }>;
    expect(wrap.props.fallback.props.hideBirthdays).toBe(true);
    const child = wrap.props.children;
    const done = await (
      child.type as (p: unknown) => Promise<ReactElement<{ hideBirthdays: boolean }>>
    )(child.props);
    expect(done.props.hideBirthdays).toBe(true);

    // 켤 때만 `1`이다. 없거나 다른 값이면 다 보여준다
    for (const jar of [{}, { sbh: '0' }] as Record<string, string>[]) {
      m.jar = jar;
      m.needsSync.mockReturnValue(false);
      el = (await SchedulePage({ searchParams: sp() })) as typeof el;
      expect(el.props.hideBirthdays).toBe(false);
    }
  });
});

describe('/schedule/list', () => {
  it('redirects to the single schedule screen, keeping a valid month', async () => {
    await expect(ScheduleListPage({ searchParams: sp({ m: '2026-10' }) })).rejects.toThrow(
      'REDIRECT /schedule?m=2026-10',
    );
    await expect(ScheduleListPage({ searchParams: sp({ m: 'x' }) })).rejects.toThrow(
      /^REDIRECT \/schedule$/,
    );
  });
});

describe('/schedule/settings', () => {
  it('passes sources and a known Google result only', async () => {
    let el = (await ScheduleSettingsPage({ searchParams: sp({ cal: 'ok' }) })) as ReactElement<{
      google: string | null;
      sources: unknown[];
    }>;
    expect(el.type).toBe(ScheduleSettingsScreen);
    expect(el.props.google).toBe('ok');
    expect(el.props.sources).toEqual([{ id: 1 }]);
    el = (await ScheduleSettingsPage({ searchParams: sp({ cal: 'weird' }) })) as typeof el;
    expect(el.props.google).toBeNull();
  });

  it('sends strangers to login', async () => {
    m.user = null;
    await expect(ScheduleSettingsPage({ searchParams: sp() })).rejects.toThrow('REDIRECT /login');
  });
});

describe('/wallet/settings', () => {
  it('attaches the plan groups that use each method', async () => {
    m.getCategories.mockResolvedValue([{ id: 1, name: '식비' }]);
    m.getMethods.mockResolvedValue([
      { id: 1, name: '신용' },
      { id: 2, name: '체크' },
    ]);
    m.getGroupMethods.mockResolvedValue([
      { id: 10, name: '생활비 고정', method_id: 1 },
      { id: 11, name: '저축', method_id: null },
    ]);
    const el = (await WalletSettingsPage()) as ReactElement<{
      categories: unknown[];
      methods: unknown[];
    }>;
    expect(el.type).toBe(SettingsScreen);
    expect(el.props.methods).toEqual([
      { id: 1, name: '신용', groups: ['생활비 고정'] },
      { id: 2, name: '체크', groups: [] },
    ]);
  });

  it('sends strangers to login', async () => {
    m.user = null;
    await expect(WalletSettingsPage()).rejects.toThrow('REDIRECT /login');
  });
});
