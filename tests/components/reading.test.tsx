import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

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
import {
  normalizeLink,
  notifyText,
  readingRows,
  readingTime,
  savedDayTitle,
  savedTime,
} from '@/components/reading/format';
import { ToastProvider } from '@/components/ui/Toast';
import { QuickProvider, useQuick } from '@/components/shell/quick';
import type { ReadingItem, SavedItem, SubscriptionRow } from '@/lib/reading/read';

const ok = (data: unknown = undefined) => ({ ok: true, data });
const TODAY = '2026-11-28';
// 2026-11-28 12:00 KST
const NOW = Date.UTC(2026, 10, 28, 3, 0, 0);

const item = (over: Partial<ReadingItem> = {}): ReadingItem => ({
  id: 1,
  title: '인덱스를 두 번 타게 만든 쿼리 플랜 읽기',
  url: 'https://example.com/a',
  source: '토스 테크',
  feed: 'toss',
  at: '2026-11-28 00:00:00',
  dated: true,
  saved: false,
  ...over,
});

const wrap = (ui: React.ReactNode) =>
  render(
    <QuickProvider>
      <ToastProvider>{ui}</ToastProvider>
    </QuickProvider>,
  );

beforeEach(() => {
  Object.values(actions).forEach((f) => f.mockReset());
  router.refresh.mockReset();
});

describe('format', () => {
  it('묶는다 - 오늘·어제·지난 며칠, 서버가 준 순서 그대로 다시 거르지 않는다', () => {
    const list = [
      ...[4, 3, 2, 1].map((id) => item({ id, feed: 'bloter', at: `2026-11-28 0${id}:00:00` })),
      item({ id: 10, at: '2026-11-27 05:00:00' }),
      item({ id: 11, at: '2026-11-24 05:00:00' }),
    ];
    const rows = readingRows(list, TODAY);
    expect(rows.map((r) => [r.item.id, r.group])).toEqual([
      [4, 'today'],
      [3, 'today'],
      [2, 'today'],
      [1, 'today'],
      [10, 'yesterday'],
      [11, 'week'],
    ]);
  });

  it('KST 자정 경계 - UTC 15시는 다음 날이다', () => {
    const rows = readingRows([item({ at: '2026-11-27 15:30:00' })], TODAY);
    expect(rows[0].group).toBe('today');
  });

  it('시각 표기', () => {
    const t = (at: string) => ({ at, dated: true });
    expect(readingTime(t('2026-11-28 00:00:00'), 'today', NOW)).toBe('3시간 전');
    expect(readingTime(t('2026-11-27 12:40:00'), 'yesterday', NOW)).toBe('21:40');
    expect(readingTime(t('2026-11-26 01:00:00'), 'week', NOW)).toBe('11/26 (목)');
    expect(readingTime({ at: '2026-11-28 02:59:00', dated: false }, 'today', NOW)).toBeNull();
    expect(savedDayTitle('2026-11-24', TODAY)).toBe('11월 24일 (화)');
    expect(savedDayTitle('2025-12-01', TODAY)).toBe('2025년 12월 1일 (월)');
  });

  it('보관 줄의 시각 - 게시일, 링크, 모르면 없음', () => {
    expect(savedTime({ at: '2026-11-26 01:00:00', feed: 'toss', dated: true })).toBe('11/26');
    expect(savedTime({ at: '2026-11-26 01:00:00', feed: 'link', dated: false })).toBe('링크');
    expect(savedTime({ at: '2026-11-26 01:00:00', feed: 'yozm', dated: false })).toBeNull();
  });

  it('링크 다듬기', () => {
    expect(normalizeLink('  example.com/a ')).toBe('https://example.com/a');
    expect(normalizeLink('http://example.com')).toBe('http://example.com');
    expect(normalizeLink('javascript://x.com')).toBeNull();
    expect(normalizeLink('localhost')).toBeNull();
    expect(normalizeLink('exa mple.com')).toBeNull();
  });

  it('알림 줄 글자', () => {
    expect(notifyText({ enabled: true, atMin: 480, days: 127 })).toBe('매일 08:00');
    expect(notifyText({ enabled: true, atMin: 1110, days: 62 })).toBe('평일 18:30');
    expect(notifyText({ enabled: false, atMin: 480, days: 127 })).toBe('꺼짐');
  });
});

describe('ReadingSummaryScreen', () => {
  const base = { now: NOW, today: TODAY, status: { fetchedAt: null, failing: 0 } };

  it('줄은 새 탭 링크이고 개수를 달지 않는다', () => {
    wrap(<ReadingSummaryScreen items={[item()]} subscribed={2} {...base} />);
    const link = screen.getByRole('link', { name: /쿼리 플랜/ });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('heading', { name: '오늘' })).toBeInTheDocument();
    expect(screen.getByText('지난 7일 것은 여기까지')).toBeInTheDocument();
  });

  it('보관은 낙관적이고 실패하면 돌아온다', async () => {
    actions.saveReading.mockResolvedValue({ ok: false, error: '보관하지 못했습니다' });
    wrap(<ReadingSummaryScreen items={[item()]} subscribed={2} {...base} />);
    const btn = screen.getByRole('button', { name: /보관$/ });
    fireEvent.click(btn);
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(btn).toHaveAttribute('aria-pressed', 'false'));
    expect(screen.getByText('보관하지 못했습니다')).toBeInTheDocument();
  });

  it('게시 시각이 없는 글은 출처만 - 방금이라 쓰지 않는다', () => {
    wrap(
      <ReadingSummaryScreen
        items={[item({ dated: false, source: '요즘IT', at: '2026-11-28 02:59:00' })]}
        subscribed={1}
        {...base}
      />,
    );
    expect(screen.getByText('요즘IT')).toBeInTheDocument();
    expect(screen.queryByText('방금')).toBeNull();
    expect(screen.getByRole('heading', { name: '오늘' })).toBeInTheDocument();
  });

  it('40줄씩 보인다', () => {
    const many = Array.from({ length: 45 }, (_, i) =>
      item({ id: i + 1, feed: `f${i}`, at: '2026-11-28 01:00:00' }),
    );
    wrap(<ReadingSummaryScreen items={many} subscribed={45} {...base} />);
    expect(screen.getAllByRole('link', { name: /쿼리 플랜/ })).toHaveLength(40);
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    expect(screen.getAllByRole('link', { name: /쿼리 플랜/ })).toHaveLength(45);
  });

  it('구독이 없으면 추천 칩 - 누르면 바로 구독하고 되돌릴 수 있다', async () => {
    actions.applyBundle.mockResolvedValue(ok({ subscribed: ['a', 'b', 'c'] }));
    actions.saveSubscriptions.mockResolvedValue(ok({ subscribed: [] }));
    wrap(<ReadingSummaryScreen items={[]} subscribed={0} {...base} />);
    fireEvent.click(screen.getByRole('button', { name: '디자인 추천' }));
    expect(actions.applyBundle).toHaveBeenCalledWith('design');
    await screen.findByText('디자인 추천 3곳을 구독했습니다');
    expect(router.refresh).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(actions.saveSubscriptions).toHaveBeenCalledWith([]));
  });

  it('가져오기가 실패한 구독이 있으면 동기화 줄이 말한다', () => {
    wrap(
      <ReadingSummaryScreen
        items={[item()]}
        subscribed={3}
        {...base}
        status={{ fetchedAt: '2026-11-28 00:00:00', failing: 2 }}
      />,
    );
    expect(screen.getByRole('link', { name: /3시간 전 가져옴\s*·\s*2곳 가져오지 못함/ })).toHaveAttribute(
      'href',
      '/reading/settings',
    );
  });
});

describe('ReadingSummaryScreen refresh', () => {
  const base = { now: NOW, today: TODAY, status: { fetchedAt: null, failing: 0 } };

  it('60초 안이면 방금 가져왔다고 말하고, 가져왔으면 다시 그린다', async () => {
    actions.refreshReadingNow.mockResolvedValueOnce(ok({ fetched: 0, failed: 0 }));
    wrap(<ReadingSummaryScreen items={[item()]} subscribed={1} {...base} />);
    fireEvent.click(screen.getByRole('button', { name: '지금 가져오기' }));
    await screen.findByText('방금 가져왔습니다');
    expect(router.refresh).not.toHaveBeenCalled();
    actions.refreshReadingNow.mockResolvedValueOnce(ok({ fetched: 2, failed: 0 }));
    fireEvent.click(screen.getByRole('button', { name: '지금 가져오기' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });

  it('rate가 하루 상한을 넘으면 3건만 보임', () => {
    wrap(
      <SubscriptionsScreen
        rows={[
          {
            slug: 'bloter',
            name: '블로터',
            site: 'https://www.bloter.net',
            category: 'news',
            bundle: null,
            foreign: false,
            subscribed: false,
            failing: false,
            rate: '하루 50건',
          },
        ]}
        notify={null}
      />,
    );
    expect(screen.getByText('하루 50건 · 3건만 보임')).toBeInTheDocument();
  });
});

describe('SavedScreen', () => {
  const saved = (over: Partial<SavedItem> = {}): SavedItem => ({
    ...item({ saved: true }),
    savedAt: '2026-11-28 01:00:00',
    ...over,
  });

  it('보관 해제 = 접히고 되돌리기', async () => {
    vi.useFakeTimers();
    try {
      actions.unsaveReading.mockResolvedValue(ok());
      actions.restoreReading.mockResolvedValue(ok());
      wrap(<SavedScreen items={[saved()]} today={TODAY} />);
      fireEvent.click(screen.getByRole('button', { name: /보관$/ }));
      await act(async () => {});
      expect(actions.unsaveReading).toHaveBeenCalledWith(1);
      await act(async () => vi.advanceTimersByTime(250));
      expect(screen.queryByRole('link', { name: /쿼리 플랜/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
      await act(async () => {});
      expect(actions.restoreReading).toHaveBeenCalledWith(1);
      expect(screen.getByRole('link', { name: /쿼리 플랜/ })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('마지막 줄을 풀어도 되돌리기가 떠 있는 동안은 빈 상태를 띄우지 않는다', async () => {
    vi.useFakeTimers();
    try {
      actions.unsaveReading.mockResolvedValue(ok());
      actions.restoreReading.mockResolvedValue(ok());
      wrap(<SavedScreen items={[saved()]} today={TODAY} />);
      fireEvent.click(screen.getByRole('button', { name: /보관$/ }));
      await act(async () => {});
      await act(async () => vi.advanceTimersByTime(1000));
      expect(screen.queryByText('보관한 글이 없습니다')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
      await act(async () => {});
      expect(screen.getByRole('link', { name: /쿼리 플랜/ })).toBeInTheDocument();
      expect(screen.queryByText('보관한 글이 없습니다')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('되돌리기 시간이 지나면 빈 상태', async () => {
    vi.useFakeTimers();
    try {
      actions.unsaveReading.mockResolvedValue(ok());
      wrap(<SavedScreen items={[saved()]} today={TODAY} />);
      fireEvent.click(screen.getByRole('button', { name: /보관$/ }));
      await act(async () => {});
      await act(async () => vi.advanceTimersByTime(5100));
      expect(screen.getByText('보관한 글이 없습니다')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('링크로 저장한 글은 호스트 · 링크', () => {
    wrap(
      <SavedScreen
        items={[
          saved({ feed: 'link', dated: false, source: 'example.com', title: 'example.com/posts' }),
        ]}
        today={TODAY}
      />,
    );
    expect(screen.getByText('링크')).toBeInTheDocument();
    expect(screen.getByText('example.com')).toBeInTheDocument();
  });

  it('비면 한 줄', () => {
    wrap(<SavedScreen items={[]} today={TODAY} />);
    expect(screen.getByText('보관한 글이 없습니다')).toBeInTheDocument();
  });
});

describe('SubscriptionsScreen', () => {
  const row = (over: Partial<SubscriptionRow>): SubscriptionRow => ({
    slug: 'toss',
    name: '토스 테크',
    site: 'https://toss.tech',
    category: 'backend',
    bundle: 'both',
    foreign: false,
    subscribed: false,
    failing: false,
    ...over,
  });

  it('토글은 즉시 저장하고 실패하면 서버가 받아 준 상태로', async () => {
    actions.saveSubscriptions.mockResolvedValueOnce({ ok: false, error: '저장하지 못했습니다' });
    wrap(<SubscriptionsScreen rows={[row({})]} notify="매일 08:00" />);
    const sw = screen.getByRole('switch', { name: /토스 테크/ });
    fireEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'));
    expect(actions.saveSubscriptions).toHaveBeenCalledWith(['toss']);
    expect(screen.getByRole('link', { name: /알림\s*매일 08:00/ })).toHaveAttribute(
      'href',
      '/settings#notify',
    );
  });

  it('분류 모두 끄기와 되돌리기, 실패한 피드는 가져오지 못함', async () => {
    actions.saveSubscriptions.mockImplementation(async (s: string[]) => ok({ subscribed: s }));
    wrap(
      <SubscriptionsScreen
        rows={[row({ subscribed: true }), row({ slug: 'kurly', name: '컬리', failing: true })]}
        notify={null}
      />,
    );
    expect(screen.getByText('가져오지 못함')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '모두 끄기' }));
    await screen.findByText('백엔드 1곳을 껐습니다');
    await waitFor(() => expect(actions.saveSubscriptions).toHaveBeenLastCalledWith([]));
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(actions.saveSubscriptions).toHaveBeenLastCalledWith(['toss']));
  });
});

describe('ReadingHost', () => {
  function Opener() {
    const { open } = useQuick();
    return (
      <button type="button" onClick={() => open('reading')}>
        열기
      </button>
    );
  }

  it('[+]로 열고, 스킴 없는 주소를 다듬어 저장한다', async () => {
    actions.saveLink.mockResolvedValue(ok({ id: 9, title: 'x', already: false }));
    wrap(
      <ReadingHost>
        <Opener />
      </ReadingHost>,
    );
    fireEvent.click(screen.getByRole('button', { name: '열기' }));
    const input = await screen.findByLabelText('주소');
    const save = screen.getByRole('button', { name: '저장' });
    expect(save).toBeDisabled();
    fireEvent.change(input, { target: { value: 'example.com/a' } });
    fireEvent.click(save);
    await waitFor(() => expect(actions.saveLink).toHaveBeenCalledWith('https://example.com/a'));
    await screen.findByText('링크를 보관했습니다');
  });

  it('예상된 실패는 시트 안에서 말한다', async () => {
    actions.saveLink.mockResolvedValue({ ok: false, error: '이 주소는 저장할 수 없습니다' });
    wrap(
      <ReadingHost>
        <Opener />
      </ReadingHost>,
    );
    fireEvent.click(screen.getByRole('button', { name: '열기' }));
    fireEvent.change(await screen.findByLabelText('주소'), {
      target: { value: 'https://example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('이 주소는 저장할 수 없습니다')).toBeInTheDocument();
    // 시트는 열린 채, 친 주소도 그대로
    expect(screen.getByLabelText('주소')).toHaveValue('https://example.com');
    expect(screen.getByLabelText('주소')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('링크를 보관했습니다')).toBeNull();
  });
});
