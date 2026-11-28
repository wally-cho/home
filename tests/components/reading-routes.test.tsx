import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Suspense, type ReactElement } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

/**
 * 읽을거리의 서버 페이지. 읽기·가져오기·세션만 흉내 내고 페이지가 돌려준 요소의 props를 본다.
 * 가져오기가 필요하면 지금 있는 글로 그린 화면을 Suspense 대체 화면으로 먼저 보내는지가 핵심이다.
 */

const m = vi.hoisted(() => ({
  user: '111' as string | null,
  getReadingList: vi.fn(),
  getSavedList: vi.fn(),
  getSubscriptions: vi.fn(),
  getReadingStatus: vi.fn(),
  countSubscriptions: vi.fn(),
  staleFeeds: vi.fn(),
  refreshFeeds: vi.fn(),
  getNotifyState: vi.fn(),
}));
vi.mock('@/auth', () => ({ currentUser: async () => m.user }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => '/reading',
}));
vi.mock('@/lib/actions', () => ({}));
vi.mock('@/lib/reading/read', () => ({
  getReadingList: m.getReadingList,
  getSavedList: m.getSavedList,
  getSubscriptions: m.getSubscriptions,
  getReadingStatus: m.getReadingStatus,
  countSubscriptions: m.countSubscriptions,
}));
vi.mock('@/lib/reading/fetch', () => ({ staleFeeds: m.staleFeeds, refreshFeeds: m.refreshFeeds }));
vi.mock('@/lib/notify/state', () => ({ getNotifyState: m.getNotifyState }));
vi.mock('@/lib/month', async (orig) => ({
  ...(await orig<typeof import('@/lib/month')>()),
  today: () => ({ y: 2026, m: 11, d: 28, ymd: '2026-11-28', ym: '2026-11' }),
}));
vi.mock('@/components/reading/format', async (orig) => ({
  ...(await orig<typeof import('@/components/reading/format')>()),
  nowMs: () => 1_700_000_000_000,
}));

import ReadingPage from '@/app/reading/page';
import ReadingSavedPage from '@/app/reading/saved/page';
import ReadingSettingsPage from '@/app/reading/settings/page';
import ReadingLayout, { metadata } from '@/app/reading/layout';
import ReadingLoading from '@/app/reading/loading';
import SavedLoading from '@/app/reading/saved/loading';
import SettingsLoading from '@/app/reading/settings/loading';
import ReadingError from '@/app/reading/error';
import { ReadingSummaryScreen } from '@/components/reading/ReadingSummaryScreen';
import { SavedScreen } from '@/components/reading/SavedScreen';
import { SubscriptionsScreen } from '@/components/reading/SubscriptionsScreen';
import { AreaLayout } from '@/components/shell/AreaLayout';

type Props = Record<string, unknown>;
const el = (x: unknown) => x as ReactElement<Props>;

const item = (id: number, title: string) => ({
  id,
  title,
  url: `https://example.com/${id}`,
  source: '토스 테크',
  feed: 'toss',
  at: '2026-11-28 00:00:00',
  saved: false,
});
const sub = (slug: string, subscribed: boolean, failing: boolean) => ({
  slug,
  name: slug,
  site: 'https://example.com',
  category: 'backend',
  bundle: null,
  subscribed,
  failing,
});

beforeEach(() => {
  m.user = '111';
  for (const f of Object.values(m)) if (typeof f === 'function') f.mockReset();
  m.getReadingList.mockResolvedValue([item(1, '있던 글')]);
  m.countSubscriptions.mockResolvedValue(3);
  m.getSubscriptions.mockResolvedValue([
    sub('toss', true, true),
    sub('pxd', true, false),
    // 구독하지 않은 피드의 실패는 세지 않는다
    sub('kakao', false, true),
  ]);
  // 동기화 줄은 getReadingStatus가 준다(구독 중 실패한 피드 수 = 1)
  m.getReadingStatus.mockResolvedValue({ fetchedAt: null, failing: 1 });
  m.staleFeeds.mockResolvedValue([]);
  m.refreshFeeds.mockResolvedValue(undefined);
  m.getSavedList.mockResolvedValue([]);
});

describe('/reading', () => {
  it('sends people without an allowed session to /login before reading anything', async () => {
    m.user = null;
    await expect(ReadingPage()).rejects.toThrow('REDIRECT /login');
    expect(m.getReadingList).not.toHaveBeenCalled();
  });

  it('renders the summary straight away when no feed is stale', async () => {
    const out = el(await ReadingPage());
    expect(out.type).toBe(ReadingSummaryScreen);
    expect(out.props).toMatchObject({
      items: [item(1, '있던 글')],
      subscribed: 3,
      today: '2026-11-28',
      now: 1_700_000_000_000,
      status: { fetchedAt: null, failing: 1 },
    });
    expect(out.props.syncing).toBeUndefined();
    expect(m.staleFeeds).toHaveBeenCalledWith('111');
    expect(m.refreshFeeds).not.toHaveBeenCalled();
  });

  it('sends the current items as a syncing fallback while stale feeds are fetched', async () => {
    m.staleFeeds.mockResolvedValue(['toss', 'pxd']);
    const out = el(await ReadingPage());
    expect(out.type).toBe(Suspense);
    const fallback = el(out.props.fallback);
    expect(fallback.type).toBe(ReadingSummaryScreen);
    expect(fallback.props).toMatchObject({ syncing: true, items: [item(1, '있던 글')], subscribed: 3 });
    // 페이지를 그리는 동안에는 아직 가져오지 않는다 - Suspense 안의 자식이 한다
    expect(m.refreshFeeds).not.toHaveBeenCalled();
  });

  it('fetches the stale feeds inside the boundary and swaps in the fresh list', async () => {
    m.staleFeeds.mockResolvedValue(['toss']);
    const out = el(await ReadingPage());
    const child = el(out.props.children);
    m.getReadingList.mockResolvedValue([item(2, '방금 가져온 글'), item(1, '있던 글')]);
    // 가져온 뒤의 동기화 줄은 다시 읽은 값이어야 한다(가져오기 전 값이 남으면 '가져오지 못함'이 안 걷힌다)
    m.getReadingStatus.mockResolvedValue({ fetchedAt: '2026-11-28 00:05:00', failing: 0 });
    const Fetched = child.type as (p: Props) => Promise<ReactElement<Props>>;
    const fresh = await Fetched(child.props);
    expect(m.refreshFeeds).toHaveBeenCalledWith(['toss']);
    expect(m.getReadingStatus).toHaveBeenCalledTimes(2);
    expect(m.getReadingStatus).toHaveBeenLastCalledWith('111');
    expect(fresh.type).toBe(ReadingSummaryScreen);
    expect(fresh.props.syncing).toBeUndefined();
    expect(fresh.props).toMatchObject({
      subscribed: 3,
      today: '2026-11-28',
      status: { fetchedAt: '2026-11-28 00:05:00', failing: 0 },
    });
    expect((fresh.props.items as { title: string }[]).map((i) => i.title)).toEqual([
      '방금 가져온 글',
      '있던 글',
    ]);
  });
});

describe('/reading/saved', () => {
  it('sends people without an allowed session to /login', async () => {
    m.user = null;
    await expect(ReadingSavedPage()).rejects.toThrow('REDIRECT /login');
    expect(m.getSavedList).not.toHaveBeenCalled();
  });

  it('passes my saved list and today to the saved screen', async () => {
    const list = [{ ...item(5, '나래가 보관한 글'), saved: true, savedAt: '2026-11-28 01:00:00' }];
    m.getSavedList.mockResolvedValue(list);
    const out = el(await ReadingSavedPage());
    expect(out.type).toBe(SavedScreen);
    expect(out.props).toEqual({ items: list, today: '2026-11-28' });
    expect(m.getSavedList).toHaveBeenCalledWith('111');
  });
});

describe('/reading/settings', () => {
  const notify = (prefs: unknown[]) => ({ canSend: true, publicKey: 'k', devices: 1, prefs });

  it('sends people without an allowed session to /login', async () => {
    m.user = null;
    await expect(ReadingSettingsPage()).rejects.toThrow('REDIRECT /login');
  });

  it('passes the catalog rows and the reading digest time as text', async () => {
    m.getNotifyState.mockResolvedValue(
      notify([
        { key: 'reading.digest', area: 'reading', label: '새 글 알림', type: 'daily', enabled: true, atMin: 480, days: 127 },
      ]),
    );
    const out = el(await ReadingSettingsPage());
    expect(out.type).toBe(SubscriptionsScreen);
    expect(out.props.notify).toBe('매일 08:00');
    expect(out.props.rows).toHaveLength(3);
  });

  it('says 꺼짐 when the digest is off and null when no reading kind exists', async () => {
    m.getNotifyState.mockResolvedValue(
      notify([
        { key: 'reading.digest', area: 'reading', label: '새 글 알림', type: 'daily', enabled: false, atMin: 480, days: 62 },
      ]),
    );
    expect(el(await ReadingSettingsPage()).props.notify).toBe('꺼짐');
    m.getNotifyState.mockResolvedValue(
      notify([{ key: 'todo.assigned', area: 'todo', label: '맡김', type: 'event', enabled: true, atMin: null, days: null }]),
    );
    expect(el(await ReadingSettingsPage()).props.notify).toBeNull();
  });

  it('still lets me pick feeds when the notify state cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    m.getNotifyState.mockRejectedValue(new Error('db down'));
    const out = el(await ReadingSettingsPage());
    expect(out.type).toBe(SubscriptionsScreen);
    expect(out.props.notify).toBeNull();
    expect(out.props.rows).toHaveLength(3);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('reading area shell pieces', () => {
  it('renders the shared area layout with the reading slug and names the tab', () => {
    const out = el(ReadingLayout({ children: null }));
    expect(out.type).toBe(AreaLayout);
    expect(out.props.slug).toBe('reading');
    expect(metadata.title).toBe('읽을거리');
  });

  it('has a skeleton for every tab, with a sync line only on the summary', () => {
    const a = render(<ReadingLoading />);
    expect(screen.getByLabelText('불러오는 중')).toBeInTheDocument();
    expect(a.container.querySelector('.reading-sync')).not.toBeNull();
    a.unmount();
    const b = render(<SavedLoading />);
    expect(screen.getByLabelText('불러오는 중')).toBeInTheDocument();
    expect(b.container.querySelector('.reading-sync')).toBeNull();
    b.unmount();
    const c = render(<SettingsLoading />);
    expect(c.container.querySelectorAll('.ui-skel-row')).toHaveLength(8);
  });

  it('shows the area error screen with a retry', () => {
    const retry = vi.fn();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ReadingError error={new Error('x')} retry={retry} />);
    expect(screen.getByText('불러오지 못했습니다')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(retry).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
});
