import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * 읽을거리 화면의 동작. reading.test.tsx가 다룬 기본 흐름 위에 경계·실패·줄 세우기를 더한다.
 * 서버 액션만 흉내 낸다. 시각은 UTC 문자열로 넣고 KST(테스트 TZ = Asia/Seoul)로 묶이는지 본다.
 */

const actions = vi.hoisted(() => ({
  applyBundle: vi.fn(),
  saveSubscriptions: vi.fn(),
  saveReading: vi.fn(),
  unsaveReading: vi.fn(),
  restoreReading: vi.fn(),
  saveLink: vi.fn(),
  refreshReadingNow: vi.fn(),
}));
vi.mock('@/lib/actions', () => actions);
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/reading' }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ReadingSummaryScreen } from '@/components/reading/ReadingSummaryScreen';
import { SavedScreen } from '@/components/reading/SavedScreen';
import { SubscriptionsScreen } from '@/components/reading/SubscriptionsScreen';
import { ReadingHost } from '@/components/reading/ReadingHost';
import { ArticleSkeleton } from '@/components/reading/ArticleSkeleton';
import {
  ago,
  hostOf,
  kstYmd,
  normalizeLink,
  overDailyCap,
  readingRows,
  savedDayTitle,
  savedTime,
  utcMs,
} from '@/components/reading/format';
import { ToastProvider } from '@/components/ui/Toast';
import { QuickProvider, useQuick } from '@/components/shell/quick';
import { FEEDS, bundleSlugs } from '@/lib/reading/catalog';
import { today } from '@/lib/month';
import type { ReadingItem, SavedItem, SubscriptionRow } from '@/lib/reading/read';

const ok = (data: unknown = undefined) => ({ ok: true, data });
const fail = (error: string) => ({ ok: false, error });
const TODAY = '2026-11-28';
// 2026-11-28 12:00 KST
const NOW = Date.UTC(2026, 10, 28, 3, 0, 0);
const status0 = { fetchedAt: null, failing: 0 };

const item = (over: Partial<ReadingItem> = {}): ReadingItem => ({
  id: 1,
  title: '나래가 고른 첫 글',
  url: 'https://example.com/a',
  source: '토스 테크',
  feed: 'toss',
  at: '2026-11-28 00:00:00',
  dated: true,
  saved: false,
  ...over,
});

const saved = (over: Partial<SavedItem> = {}): SavedItem => ({
  ...item({ saved: true }),
  savedAt: '2026-11-28 01:00:00',
  ...over,
});

const wrap = (ui: React.ReactNode) =>
  render(
    <QuickProvider>
      <ToastProvider>{ui}</ToastProvider>
    </QuickProvider>,
  );

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  Object.values(actions).forEach((f) => f.mockReset());
  // 기본은 한 곳을 새로 가져온 경우다. 그때만 화면을 다시 그린다
  actions.refreshReadingNow.mockResolvedValue(ok({ fetched: 1, failed: 0 }));
  router.refresh.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.className = '';
  window.history.replaceState(null, '');
});

// ── format ─────────────────────────────────────────────────

describe('format', () => {
  it('ago says not yet fetched for null, then minutes, hours and days', () => {
    expect(ago(null, NOW)).toBe('아직 안 가져옴');
    expect(ago('2026-11-28 02:59:30', NOW)).toBe('방금');
    expect(ago('2026-11-28 02:48:00', NOW)).toBe('12분 전');
    expect(ago('2026-11-26 01:00:00', NOW)).toBe('2일 전');
  });

  it('utcMs reads bare UTC strings and ones that already carry a zone the same way', () => {
    const t = Date.UTC(2026, 10, 28, 0, 0, 0);
    expect(utcMs('2026-11-28 00:00:00')).toBe(t);
    expect(utcMs('2026-11-28T00:00:00Z')).toBe(t);
    expect(utcMs('2026-11-28T09:00:00+09:00')).toBe(t);
  });

  it('kstYmd flips to the next day at 15:00 UTC, for strings and epoch numbers', () => {
    expect(kstYmd('2026-11-27 14:59:59')).toBe('2026-11-27');
    expect(kstYmd('2026-11-27 15:00:00')).toBe('2026-11-28');
    expect(kstYmd(Date.UTC(2026, 10, 27, 15, 0, 0))).toBe('2026-11-28');
  });

  // 7일 창·피드마다 하루 3건·정렬은 서버(lib/reading/read.ts의 visibleItems)가 한다 -
  // tests/db/reading.test.ts가 본다. 화면은 받은 순서대로 날짜 묶음만 붙인다
  it('readingRows counts a future timestamp as today and keeps the server order', () => {
    const rows = readingRows(
      [
        item({ id: 3, at: '2026-11-30 01:00:00', feed: 'geeknews' }),
        item({ id: 2, at: '2026-11-28 01:00:00', feed: 'pxd' }),
        item({ id: 1, at: '2026-11-27 14:59:59' }),
        item({ id: 4, at: '2026-11-22 03:00:00' }),
      ],
      TODAY,
    );
    expect(rows.map((r) => [r.item.id, r.group])).toEqual([
      [3, 'today'],
      [2, 'today'],
      [1, 'yesterday'],
      [4, 'week'],
    ]);
  });

  it('readingRows keeps every item it is given, because the server already capped them', () => {
    const list = [1, 2, 3, 4].map((n) => item({ id: n, feed: 'bloter', at: `2026-11-28 0${n}:00:00` }));
    expect(readingRows(list, TODAY)).toHaveLength(4);
  });

  it('savedDayTitle says 오늘 for today or a future day and 어제 for yesterday', () => {
    expect(savedDayTitle('2026-11-28', TODAY)).toBe('오늘');
    expect(savedDayTitle('2026-11-29', TODAY)).toBe('오늘');
    expect(savedDayTitle('2026-11-27', TODAY)).toBe('어제');
  });

  it('savedTime shows the KST publish date, or 링크 for a saved link', () => {
    expect(savedTime({ at: '2026-11-25 16:00:00', feed: 'toss', dated: true })).toBe('11/26');
    expect(savedTime({ at: '2026-11-25 16:00:00', feed: 'link', dated: true })).toBe('링크');
  });

  it('normalizeLink refuses other schemes, edge dots and unparsable hosts', () => {
    expect(normalizeLink('ftp://example.com')).toBeNull();
    expect(normalizeLink('.example.com')).toBeNull();
    expect(normalizeLink('example.com.')).toBeNull();
    expect(normalizeLink('https://exa[mple.com')).toBeNull();
    expect(normalizeLink('')).toBeNull();
  });

  it('hostOf drops www and returns the input when it is not a url', () => {
    expect(hostOf('https://www.toss.tech/blog')).toBe('toss.tech');
    expect(hostOf('not a url')).toBe('not a url');
  });

  it('overDailyCap is true only for a daily rate above three', () => {
    expect(overDailyCap('하루 50건')).toBe(true);
    expect(overDailyCap('하루 3건')).toBe(false);
    expect(overDailyCap('주 5건')).toBe(false);
    expect(overDailyCap(undefined)).toBe(false);
  });
});

// ── 요약 ───────────────────────────────────────────────────

describe('ReadingSummaryScreen', () => {
  const base = { now: NOW, today: TODAY, status: status0 };

  it('groups across the KST midnight using the real clock: 14:59 UTC is yesterday, 15:00 UTC is today', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 2026-11-28 12:00 KST
    vi.setSystemTime(NOW);
    wrap(
      <ReadingSummaryScreen
        items={[
          item({ id: 1, title: '자정 직전 글', at: '2026-11-27 14:59:00' }),
          item({ id: 2, title: '자정 직후 글', at: '2026-11-27 15:00:00' }),
        ]}
        subscribed={1}
        status={status0}
        now={Date.now()}
        today={today().ymd}
      />,
    );
    const todaySec = screen.getByRole('heading', { name: '오늘' }).closest('section')!;
    const ydaySec = screen.getByRole('heading', { name: '어제' }).closest('section')!;
    expect(within(todaySec).getByRole('link', { name: /자정 직후 글/ })).toBeInTheDocument();
    expect(within(todaySec).getByText('12시간 전')).toBeInTheDocument();
    expect(within(ydaySec).getByRole('link', { name: /자정 직전 글/ })).toBeInTheDocument();
    expect(within(ydaySec).getByText('23:59')).toBeInTheDocument();
  });

  it('leaves the time empty for an item whose feed had no publish date, instead of saying 방금', () => {
    wrap(
      <ReadingSummaryScreen
        items={[item({ id: 7, title: '날짜 없는 글', at: '2026-11-28 02:59:00', dated: false })]}
        subscribed={1}
        status={status0}
        now={NOW}
        today="2026-11-28"
      />,
    );
    const row = screen.getByRole('link', { name: /날짜 없는 글/ });
    expect(row).not.toHaveTextContent('방금');
    expect(row).not.toHaveTextContent(/분 전|시간 전/);
  });

  it('draws every row the server sent, in the order it sent them', () => {
    const three = [3, 2, 1].map((n) =>
      item({ id: n, title: `블로터 ${n}`, feed: 'bloter', at: `2026-11-28 0${n}:00:00` }),
    );
    wrap(<ReadingSummaryScreen items={three} subscribed={1} {...base} />);
    expect(screen.getAllByRole('link', { name: /블로터/ }).map((a) => a.textContent)).toEqual([
      expect.stringContaining('블로터 3'),
      expect.stringContaining('블로터 2'),
      expect.stringContaining('블로터 1'),
    ]);
  });

  it('unsaves an already saved row through unsaveReading', async () => {
    actions.unsaveReading.mockResolvedValue(ok());
    wrap(<ReadingSummaryScreen items={[item({ saved: true })]} subscribed={1} {...base} />);
    const btn = screen.getByRole('button', { name: /보관$/ });
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(btn);
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => expect(actions.unsaveReading).toHaveBeenCalledWith(1));
    expect(actions.saveReading).not.toHaveBeenCalled();
  });

  it('ignores a second tap on the same row while the first save is in flight', async () => {
    const d = deferred<unknown>();
    actions.saveReading.mockReturnValue(d.promise);
    wrap(<ReadingSummaryScreen items={[item()]} subscribed={1} {...base} />);
    const btn = screen.getByRole('button', { name: /보관$/ });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await act(async () => d.resolve(ok()));
    expect(actions.saveReading).toHaveBeenCalledTimes(1);
    expect(btn).toHaveAttribute('aria-pressed', 'true');
  });

  it('falls back to a default message when unsaving fails without one', async () => {
    actions.unsaveReading.mockResolvedValue(fail(''));
    wrap(<ReadingSummaryScreen items={[item({ saved: true })]} subscribed={1} {...base} />);
    fireEvent.click(screen.getByRole('button', { name: /보관$/ }));
    expect(await screen.findByText('보관을 풀지 못했습니다')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /보관$/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('drops the optimistic state when the server sends a new list', async () => {
    const d = deferred<unknown>();
    actions.saveReading.mockReturnValue(d.promise);
    const r = wrap(<ReadingSummaryScreen items={[item()]} subscribed={1} {...base} />);
    fireEvent.click(screen.getByRole('button', { name: /보관$/ }));
    expect(screen.getByRole('button', { name: /보관$/ })).toHaveAttribute('aria-pressed', 'true');
    // 서버가 아직 보관 안 된 새 목록을 주면 서버를 믿는다
    r.rerender(
      <QuickProvider>
        <ToastProvider>
          <ReadingSummaryScreen items={[item()]} subscribed={1} {...base} />
        </ToastProvider>
      </QuickProvider>,
    );
    expect(screen.getByRole('button', { name: /보관$/ })).toHaveAttribute('aria-pressed', 'false');
    await act(async () => d.resolve(ok()));
  });

  it('brings the empty state back with the server message when a bundle fails', async () => {
    actions.applyBundle.mockResolvedValue(fail('구독할 수 없는 묶음입니다'));
    wrap(<ReadingSummaryScreen items={[]} subscribed={0} {...base} />);
    fireEvent.click(screen.getByRole('button', { name: '백엔드 추천' }));
    expect(await screen.findByText('구독할 수 없는 묶음입니다')).toBeInTheDocument();
    expect(screen.getByText('구독할 곳을 고르세요')).toBeInTheDocument();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('shows the first-fetch skeleton right after a bundle chip while still at zero subscriptions', async () => {
    actions.applyBundle.mockResolvedValue(ok({ subscribed: ['toss'] }));
    wrap(<ReadingSummaryScreen items={[]} subscribed={0} {...base} />);
    fireEvent.click(screen.getByRole('button', { name: '둘 다' }));
    expect(await screen.findByText('처음 가져오는 중')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '지금 가져오기' })).toBeDisabled();
    expect(screen.queryByText('구독할 곳을 고르세요')).toBeNull();
  });

  it('says it could not undo when undoing a bundle fails', async () => {
    actions.applyBundle.mockResolvedValue(ok({ subscribed: ['toss'] }));
    actions.saveSubscriptions.mockResolvedValue(fail('되돌릴 수 없습니다'));
    wrap(<ReadingSummaryScreen items={[]} subscribed={0} {...base} />);
    fireEvent.click(screen.getByRole('button', { name: '디자인 추천' }));
    fireEvent.click(await screen.findByRole('button', { name: '되돌리기' }));
    expect(await screen.findByText('되돌릴 수 없습니다')).toBeInTheDocument();
  });

  it('says 가져오는 중 and disables refresh while the server is syncing with items on screen', () => {
    wrap(<ReadingSummaryScreen items={[item()]} subscribed={1} {...base} syncing />);
    expect(screen.getByText('가져오는 중')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '지금 가져오기' })).toBeDisabled();
    expect(screen.getByRole('link', { name: /나래가 고른 첫 글/ })).toBeInTheDocument();
  });

  it('shows a skeleton instead of the empty message on the first sync', () => {
    const r = wrap(<ReadingSummaryScreen items={[]} subscribed={2} {...base} syncing />);
    expect(screen.getByText('처음 가져오는 중')).toBeInTheDocument();
    expect(screen.queryByText('최근 7일 새 글이 없습니다')).toBeNull();
    expect(r.container.querySelectorAll('.reading-skel').length).toBeGreaterThan(0);
  });

  it('fetches now from the refresh button and redraws when something was fetched', async () => {
    wrap(<ReadingSummaryScreen items={[item()]} subscribed={1} {...base} />);
    fireEvent.click(screen.getByRole('button', { name: '지금 가져오기' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(actions.refreshReadingNow).toHaveBeenCalledTimes(1);
  });

  it('redraws when a fetch failed too, so the failing count updates', async () => {
    actions.refreshReadingNow.mockResolvedValue(ok({ fetched: 0, failed: 1 }));
    wrap(<ReadingSummaryScreen items={[item()]} subscribed={1} {...base} />);
    fireEvent.click(screen.getByRole('button', { name: '지금 가져오기' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  });

  it('only says 방금 가져왔습니다 without redrawing when the server skipped every feed', async () => {
    actions.refreshReadingNow.mockResolvedValue(ok({ fetched: 0, failed: 0 }));
    wrap(<ReadingSummaryScreen items={[item()]} subscribed={1} {...base} />);
    fireEvent.click(screen.getByRole('button', { name: '지금 가져오기' }));
    expect(await screen.findByText('방금 가져왔습니다')).toBeInTheDocument();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('shows the server message and does not redraw when fetching now fails', async () => {
    actions.refreshReadingNow.mockResolvedValue(fail('잠시 뒤에 다시 해주세요'));
    wrap(<ReadingSummaryScreen items={[item()]} subscribed={1} {...base} />);
    fireEvent.click(screen.getByRole('button', { name: '지금 가져오기' }));
    expect(await screen.findByText('잠시 뒤에 다시 해주세요')).toBeInTheDocument();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('offers a retry when every subscription failed and nothing is left to show', async () => {
    wrap(
      <ReadingSummaryScreen
        items={[]}
        subscribed={2}
        {...base}
        status={{ fetchedAt: null, failing: 2 }}
      />,
    );
    expect(screen.getByText('글을 가져오지 못했습니다')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(actions.refreshReadingNow).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: '2곳 가져오지 못함' })).toHaveAttribute(
      'href',
      '/reading/settings',
    );
  });

  it('points to the subscriptions when the last seven days are empty', () => {
    wrap(
      <ReadingSummaryScreen
        // 7일 밖의 글은 서버가 걸러서 보내지 않는다
        items={[]}
        subscribed={2}
        {...base}
        status={{ fetchedAt: '2026-11-28 02:30:00', failing: 0 }}
      />,
    );
    expect(screen.getByText('최근 7일 새 글이 없습니다')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '구독 보기' })).toHaveAttribute(
      'href',
      '/reading/settings',
    );
    expect(screen.getByText('30분 전 가져옴')).toBeInTheDocument();
    expect(screen.queryByText('지난 7일 것은 여기까지')).toBeNull();
  });
});

// ── 보관 ───────────────────────────────────────────────────

describe('SavedScreen', () => {
  it('groups by the KST day it was saved, newest saved first', () => {
    wrap(
      <SavedScreen
        items={[
          saved({ id: 1, title: '어제 밤 보관', savedAt: '2026-11-27 14:59:00' }),
          saved({ id: 2, title: '오늘 새벽 보관', savedAt: '2026-11-27 15:00:00' }),
          saved({ id: 3, title: '지난주 보관', savedAt: '2026-11-20 03:00:00' }),
        ]}
        today={TODAY}
      />,
    );
    const heads = screen.getAllByRole('heading').map((h) => h.textContent);
    expect(heads).toEqual(['오늘', '어제', '11월 20일 (금)']);
    const links = screen.getAllByRole('link').map((a) => a.textContent);
    expect(links[0]).toMatch('오늘 새벽 보관');
    expect(links[1]).toMatch('어제 밤 보관');
  });

  it('brings the row back with the server message when unsaving fails', async () => {
    actions.unsaveReading.mockResolvedValue(fail('보관을 풀 수 없습니다'));
    wrap(<SavedScreen items={[saved()]} today={TODAY} />);
    fireEvent.click(screen.getByRole('button', { name: /보관$/ }));
    expect(await screen.findByText('보관을 풀 수 없습니다')).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: /보관$/ });
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    expect(btn.closest('.reading-item')).not.toHaveClass('is-leaving');
    expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull();
  });

  it('sends one unsave even when the row is tapped twice while it collapses', async () => {
    actions.unsaveReading.mockResolvedValue(ok());
    wrap(<SavedScreen items={[saved()]} today={TODAY} />);
    const btn = screen.getByRole('button', { name: /보관$/ });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await screen.findByText('보관을 풀었습니다');
    expect(actions.unsaveReading).toHaveBeenCalledTimes(1);
  });

  it('hides the row again and says so when the undo fails', async () => {
    vi.useFakeTimers();
    actions.unsaveReading.mockResolvedValue(ok());
    actions.restoreReading.mockResolvedValue(fail('되돌릴 수 없습니다'));
    wrap(<SavedScreen items={[saved()]} today={TODAY} />);
    fireEvent.click(screen.getByRole('button', { name: /보관$/ }));
    await act(async () => {});
    await act(async () => vi.advanceTimersByTime(250));
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await act(async () => {});
    expect(screen.getByText('되돌릴 수 없습니다')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /나래가 고른 첫 글/ })).toBeNull();
  });

  it('flashes a restored row and stops flashing after a moment', async () => {
    vi.useFakeTimers();
    actions.unsaveReading.mockResolvedValue(ok());
    actions.restoreReading.mockResolvedValue(ok());
    wrap(<SavedScreen items={[saved()]} today={TODAY} />);
    fireEvent.click(screen.getByRole('button', { name: /보관$/ }));
    await act(async () => {});
    await act(async () => vi.advanceTimersByTime(250));
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await act(async () => {});
    const row = () => screen.getByRole('link', { name: /나래가 고른 첫 글/ }).closest('.reading-item');
    expect(row()).toHaveClass('is-flash');
    await act(async () => vi.advanceTimersByTime(1000));
    expect(row()).not.toHaveClass('is-flash');
  });

  it('shows fifty rows and more on 더 보기', () => {
    const many = Array.from({ length: 52 }, (_, i) =>
      saved({ id: i + 1, title: `보관 글 ${i + 1}`, savedAt: '2026-11-28 01:00:00' }),
    );
    wrap(<SavedScreen items={many} today={TODAY} />);
    expect(screen.getAllByRole('link', { name: /보관 글/ })).toHaveLength(50);
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    expect(screen.getAllByRole('link', { name: /보관 글/ })).toHaveLength(52);
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();
  });
});

// ── 구독 ───────────────────────────────────────────────────

describe('SubscriptionsScreen', () => {
  const row = (over: Partial<SubscriptionRow> & { rate?: string }) => ({
    slug: 'toss',
    name: '토스 테크',
    site: 'https://toss.tech',
    category: 'backend' as const,
    bundle: 'both' as const,
    foreign: false,
    subscribed: false,
    failing: false,
    ...over,
  });
  const two = [row({}), row({ slug: 'kurly', name: '컬리 기술', site: 'https://helloworld.kurly.com' })];
  const sw = (name: RegExp) => screen.getByRole('switch', { name });

  it('tags a foreign feed with 해외 next to its name and leaves a Korean one untagged', () => {
    wrap(
      <SubscriptionsScreen
        rows={[row({}), row({ slug: 'cloudflare', name: 'Cloudflare Blog', site: 'https://blog.cloudflare.com', foreign: true })]}
        notify={null}
      />,
    );
    expect(sw(/Cloudflare Blog/)).toHaveAccessibleName(/Cloudflare Blog\s*해외/);
    expect(sw(/토스 테크/)).not.toHaveAccessibleName(/해외/);
    expect(screen.getAllByText('해외')).toHaveLength(1);
  });

  it('sends only the newest state after the in-flight save, one at a time', async () => {
    const first = deferred<unknown>();
    actions.saveSubscriptions
      .mockReturnValueOnce(first.promise)
      .mockImplementation(async (s: string[]) => ok({ subscribed: s }));
    wrap(<SubscriptionsScreen rows={two} notify={null} />);
    fireEvent.click(sw(/토스 테크/));
    // 첫 저장이 서버로 나간 뒤에 두 번 더 누른다
    await act(async () => {});
    expect(actions.saveSubscriptions).toHaveBeenCalledTimes(1);
    fireEvent.click(sw(/컬리 기술/));
    fireEvent.click(sw(/토스 테크/));
    expect(sw(/토스 테크/)).toHaveAttribute('aria-checked', 'false');
    expect(sw(/컬리 기술/)).toHaveAttribute('aria-checked', 'true');
    await act(async () => {});
    expect(actions.saveSubscriptions).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve(ok({ subscribed: ['toss'] })));
    await waitFor(() => expect(actions.saveSubscriptions).toHaveBeenCalledTimes(2));
    expect(actions.saveSubscriptions.mock.calls).toEqual([[['toss']], [['kurly']]]);
  });

  it('collapses taps made before the first save starts into one save of the final state', async () => {
    actions.saveSubscriptions.mockImplementation(async (s: string[]) => ok({ subscribed: s }));
    wrap(<SubscriptionsScreen rows={two} notify={null} />);
    fireEvent.click(sw(/토스 테크/));
    fireEvent.click(sw(/컬리 기술/));
    fireEvent.click(sw(/토스 테크/));
    await waitFor(() => expect(actions.saveSubscriptions).toHaveBeenCalled());
    await act(async () => {});
    expect(actions.saveSubscriptions.mock.calls).toEqual([[['kurly']]]);
  });

  it('reverts to the last state the server accepted, not the initial one', async () => {
    actions.saveSubscriptions
      .mockResolvedValueOnce(ok({ subscribed: ['toss'] }))
      .mockResolvedValueOnce(fail('저장 실패'));
    wrap(<SubscriptionsScreen rows={two} notify={null} />);
    fireEvent.click(sw(/토스 테크/));
    await waitFor(() => expect(actions.saveSubscriptions).toHaveBeenCalledTimes(1));
    fireEvent.click(sw(/컬리 기술/));
    expect(await screen.findByText('저장 실패')).toBeInTheDocument();
    expect(sw(/토스 테크/)).toHaveAttribute('aria-checked', 'true');
    expect(sw(/컬리 기술/)).toHaveAttribute('aria-checked', 'false');
  });

  it('marks the screen busy while a save is queued', async () => {
    const d = deferred<unknown>();
    actions.saveSubscriptions.mockReturnValue(d.promise);
    const r = wrap(<SubscriptionsScreen rows={two} notify={null} />);
    fireEvent.click(sw(/토스 테크/));
    expect(r.container.querySelector('main')).toHaveAttribute('aria-busy', 'true');
    await act(async () => d.resolve(ok({ subscribed: ['toss'] })));
    expect(r.container.querySelector('main')).not.toHaveAttribute('aria-busy');
  });

  it('adds a bundle on top of the current picks and the undo takes only those back', async () => {
    actions.saveSubscriptions.mockImplementation(async (s: string[]) => ok({ subscribed: s }));
    const rows = FEEDS.map((f) =>
      row({ slug: f.slug, name: f.name, site: f.site, category: f.category, bundle: f.bundle }),
    );
    const backend = bundleSlugs('backend');
    wrap(<SubscriptionsScreen rows={rows} notify={null} />);
    fireEvent.click(screen.getByRole('button', { name: '백엔드 추천' }));
    expect(await screen.findByText(`백엔드 추천 ${backend.length}곳을 더했습니다`)).toBeInTheDocument();
    await waitFor(() => expect(actions.saveSubscriptions).toHaveBeenCalledTimes(1));
    expect([...actions.saveSubscriptions.mock.calls[0][0]].sort()).toEqual([...backend].sort());
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(actions.saveSubscriptions).toHaveBeenLastCalledWith([]));
  });

  it('says everything is already picked and saves nothing when a bundle adds no feed', () => {
    const rows = FEEDS.filter((f) => bundleSlugs('design').includes(f.slug)).map((f) =>
      row({ slug: f.slug, name: f.name, site: f.site, category: f.category, subscribed: true }),
    );
    wrap(<SubscriptionsScreen rows={rows} notify={null} />);
    fireEvent.click(screen.getByRole('button', { name: '디자인 추천' }));
    expect(screen.getByText('이미 모두 구독 중입니다')).toBeInTheDocument();
    expect(actions.saveSubscriptions).not.toHaveBeenCalled();
  });

  it('turns a whole category on when none of it is picked', async () => {
    actions.saveSubscriptions.mockImplementation(async (s: string[]) => ok({ subscribed: s }));
    wrap(<SubscriptionsScreen rows={two} notify={null} />);
    fireEvent.click(screen.getByRole('button', { name: '모두 켜기' }));
    expect(await screen.findByText('백엔드 2곳을 켰습니다')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '모두 끄기' })).toBeInTheDocument();
    await waitFor(() => expect(actions.saveSubscriptions).toHaveBeenCalledWith(['toss', 'kurly']));
  });

  it('shows the rate with a cap note above three a day, otherwise the site host', () => {
    wrap(
      <SubscriptionsScreen
        rows={[
          row({ slug: 'bloter', name: '블로터', rate: '하루 50건', category: 'news' }),
          row({ slug: 'pxd', name: 'pxd', rate: '주 2건', category: 'design' }),
          row({ slug: 'toss', name: '토스 테크', site: 'https://www.toss.tech' }),
        ]}
        notify={null}
      />,
    );
    expect(screen.getByText('하루 50건 · 3건만 보임')).toBeInTheDocument();
    expect(screen.getByText('주 2건')).toBeInTheDocument();
    expect(screen.getByText('toss.tech')).toBeInTheDocument();
  });

  it('draws no section for a category without feeds and only an arrow when notify is unknown', () => {
    const r = wrap(<SubscriptionsScreen rows={[row({})]} notify={null} />);
    const heads = screen.getAllByRole('heading').map((h) => h.textContent);
    expect(heads).toContain('백엔드');
    expect(heads).not.toContain('디자인');
    expect(r.container.querySelector('.reading-notify-state')).toBeNull();
  });
});

// ── 링크 저장 시트 ─────────────────────────────────────────

describe('ReadingHost', () => {
  function Opener() {
    const { open } = useQuick();
    return (
      <button type="button" onClick={() => open('reading')}>
        열기
      </button>
    );
  }
  const host = () =>
    wrap(
      <ReadingHost>
        <Opener />
      </ReadingHost>,
    );
  const openSheet = async () => {
    fireEvent.click(screen.getByRole('button', { name: '열기' }));
    return screen.findByLabelText('주소');
  };
  const dialog = () => screen.queryByRole('dialog', { name: '링크 저장' });

  it('closes on back and reopens with the unsaved address still typed', async () => {
    host();
    fireEvent.change(await openSheet(), { target: { value: 'example.com/draft' } });
    act(() => window.history.back());
    await waitFor(() => expect(dialog()).toBeNull());
    expect(await openSheet()).toHaveValue('example.com/draft');
    expect(actions.saveLink).not.toHaveBeenCalled();
  });

  it('keeps the draft when closed with Escape', async () => {
    host();
    fireEvent.change(await openSheet(), { target: { value: 'example.com/esc' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(dialog()).toBeNull());
    expect(await openSheet()).toHaveValue('example.com/esc');
  });

  it('starts empty again after a successful save', async () => {
    actions.saveLink.mockResolvedValue(ok({ id: 9, title: '글', already: false }));
    host();
    fireEvent.change(await openSheet(), { target: { value: 'example.com/a' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await screen.findByText('링크를 보관했습니다');
    await waitFor(() => expect(dialog()).toBeNull());
    expect(await openSheet()).toHaveValue('');
  });

  it('says the link was already saved and offers no undo', async () => {
    actions.saveLink.mockResolvedValue(ok({ id: 9, title: '글', already: true }));
    host();
    fireEvent.change(await openSheet(), { target: { value: 'https://example.com/a' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('이미 보관한 링크입니다')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull();
  });

  it('undoes a new save by unsaving that item', async () => {
    actions.saveLink.mockResolvedValue(ok({ id: 42, title: '글', already: false }));
    actions.unsaveReading.mockResolvedValue(ok());
    host();
    fireEvent.change(await openSheet(), { target: { value: 'example.com/a' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    fireEvent.click(await screen.findByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(actions.unsaveReading).toHaveBeenCalledWith(42));
  });

  it('says it could not undo when unsaving the new link fails', async () => {
    actions.saveLink.mockResolvedValue(ok({ id: 42, title: '글', already: false }));
    actions.unsaveReading.mockResolvedValue(fail(''));
    host();
    fireEvent.change(await openSheet(), { target: { value: 'example.com/a' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    fireEvent.click(await screen.findByRole('button', { name: '되돌리기' }));
    expect(await screen.findByText('되돌리지 못했습니다')).toBeInTheDocument();
  });

  it('keeps the sheet open with a retry message when the action throws', async () => {
    actions.saveLink.mockRejectedValue(new Error('network'));
    host();
    fireEvent.change(await openSheet(), { target: { value: 'example.com/a' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('저장하지 못했습니다. 다시 눌러 주세요')).toBeInTheDocument();
    expect(dialog()).toBeInTheDocument();
  });

  it('clears the error as soon as the address is edited', async () => {
    actions.saveLink.mockResolvedValue(fail('막힌 주소입니다'));
    host();
    const input = await openSheet();
    fireEvent.change(input, { target: { value: 'example.com/a' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await screen.findByText('막힌 주소입니다');
    fireEvent.change(input, { target: { value: 'example.com/b' } });
    expect(screen.queryByText('막힌 주소입니다')).toBeNull();
  });

  it('does not submit an address that cannot be saved from the keyboard done key', async () => {
    host();
    const input = await openSheet();
    fireEvent.change(input, { target: { value: 'not a link' } });
    fireEvent.submit(input.closest('form')!);
    expect(actions.saveLink).not.toHaveBeenCalled();
  });

  it('stays open when closed while the save is still running', async () => {
    const d = deferred<unknown>();
    actions.saveLink.mockReturnValue(d.promise);
    host();
    fireEvent.change(await openSheet(), { target: { value: 'example.com/a' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(dialog()).toBeInTheDocument();
    fireEvent.submit(document.getElementById('reading-link-form')!);
    expect(actions.saveLink).toHaveBeenCalledTimes(1);
    await act(async () => d.resolve(ok({ id: 1, title: '글', already: false })));
    await waitFor(() => expect(dialog()).toBeNull());
  });
});

describe('ArticleSkeleton', () => {
  it('draws a sync line only when asked, plus one head per group', () => {
    const a = render(<ArticleSkeleton groups={[2, 1]} sync />);
    expect(a.container.querySelector('.reading-sync')).not.toBeNull();
    expect(a.container.querySelectorAll('.ui-section')).toHaveLength(2);
    expect(a.container.querySelectorAll('.reading-skel')).toHaveLength(3);
    a.unmount();
    const b = render(<ArticleSkeleton groups={[1]} />);
    expect(b.container.querySelector('.reading-sync')).toBeNull();
  });
});
