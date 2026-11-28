import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Suspense, type ReactElement } from 'react';

const m = vi.hoisted(() => ({
  saveAreaPref: vi.fn(),
  signOut: vi.fn(),
  getHubCard: vi.fn(),
  pathname: '/settings',
}));
vi.mock('@/lib/actions', () => ({
  saveAreaPref: m.saveAreaPref,
  signOut: m.signOut,
  saveMemberName: vi.fn(),
  saveMemberColor: vi.fn(),
}));
vi.mock('@/lib/hub', () => ({ getHubCard: m.getHubCard }));
vi.mock('@/auth', () => ({ currentUser: async () => 'me' }));
vi.mock('next/navigation', () => ({
  usePathname: () => m.pathname,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { HubCard, HubCardSkeleton } from '@/components/platform/HubCard';
import { Hub, HubCardLoader, areaEntryHref } from '@/components/platform/Hub';
import { ServiceSettings } from '@/components/platform/ServiceSettings';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { QuickBar } from '@/components/shell/QuickBar';
import { SCHEDULE, WALLET, type Area } from '@/lib/areas';

type Props = Record<string, unknown>;
const props = (el: unknown) => (el as ReactElement<Props>).props;

beforeEach(() => {
  m.saveAreaPref.mockReset().mockResolvedValue({ ok: true, data: undefined });
  m.getHubCard.mockReset();
});

describe('HubCard', () => {
  it('links the whole card and shows headline, at most two lines and an alert', () => {
    render(
      <HubCard
        area={SCHEDULE}
        href="/schedule?m=2026-11"
        summary={{
          headline: '오늘 일정 2건',
          tone: 'ok',
          lines: ['10:30 치과', '종일 결혼식', '셋째 줄은 버린다'],
          alert: '나래 연결 끊김',
        }}
      />,
    );
    const card = screen.getByRole('link');
    expect(card).toHaveAttribute('href', '/schedule?m=2026-11');
    expect(card).toHaveTextContent('일정');
    expect(screen.getByText('오늘 일정 2건')).toHaveClass('is-ok');
    expect(screen.queryByText('셋째 줄은 버린다')).toBeNull();
    expect(screen.getByText('나래 연결 끊김')).toHaveClass('neg');
  });

  it('follows the summary href and colors a failure', () => {
    render(
      <HubCard
        area={SCHEDULE}
        href="/schedule"
        summary={{
          headline: '캘린더를 연결하세요',
          tone: 'muted',
          lines: [],
          href: '/schedule/settings',
        }}
      />,
    );
    expect(screen.getByRole('link')).toHaveAttribute('href', '/schedule/settings');
    expect(screen.getByText('캘린더를 연결하세요')).toHaveClass('is-muted');
  });

  it('is a small header-only card without a summary', () => {
    const { container } = render(<HubCard area={WALLET} href="/wallet" summary={null} />);
    expect(container.querySelector('.hub-card')).toHaveClass('is-small');
  });

  it('names what it is waiting for', () => {
    render(<HubCardSkeleton area={WALLET} />);
    expect(screen.getByLabelText('가계부 불러오는 중')).toHaveAttribute('aria-busy', 'true');
  });
});

describe('Hub', () => {
  it('opens month areas at this month', () => {
    expect(areaEntryHref(WALLET, '2026-11')).toBe('/wallet?m=2026-11');
    expect(areaEntryHref({ ...WALLET, axis: 'none' }, '2026-11')).toBe('/wallet');
  });

  it('loads a summary only for areas that publish one', async () => {
    m.getHubCard.mockResolvedValue({ headline: 'h', tone: 'ok', lines: [] });
    const a = (await HubCardLoader({ area: WALLET, ym: '2026-11' })) as ReactElement<Props>;
    // 보는 사람을 넘긴다 - 할 일 카드가 담당을 `나`로 부른다
    expect(m.getHubCard).toHaveBeenCalledWith('wallet', { viewer: 'me' });
    expect(a.props.href).toBe('/wallet?m=2026-11');
    expect(a.props.summary).toEqual({ headline: 'h', tone: 'ok', lines: [] });
    const quiet: Area = { ...SCHEDULE, summary: false };
    const b = (await HubCardLoader({ area: quiet, ym: '2026-11' })) as ReactElement<Props>;
    expect(b.props.summary).toBeNull();
    expect(m.getHubCard).toHaveBeenCalledTimes(1);
  });

  it('draws the wordmark, today, gear, a card per area and the quick bar', () => {
    const el = Hub({ areas: [WALLET, SCHEDULE], today: { ymd: '2026-11-28', ym: '2026-11' } });
    const [header, main, bar] = props(el).children as ReactElement<Props>[];
    // 상단 바는 그대로 그려 본다
    render(header);
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    expect(screen.getByRole('banner')).toHaveTextContent('11월 28일 (토)');
    expect(screen.getByRole('link', { name: '서비스 설정' })).toHaveAttribute('href', '/settings');
    // 카드는 영역마다 Suspense 하나
    const kids = (props(main).children as unknown[])
      .flat()
      .filter(Boolean) as ReactElement<Props>[];
    expect(props(main).className).toContain('has-quick');
    expect(kids.map((k) => k.type)).toEqual([Suspense, Suspense]);
    expect(props(kids[0].props.children).area).toBe(WALLET);
    expect(bar.type).toBe(QuickBar);
    expect(bar.props.actions).toEqual([WALLET.quick]);
  });

  it('asks to turn areas on when every area is hidden', () => {
    const el = Hub({ areas: [], today: { ymd: '2026-11-28', ym: '2026-11' } });
    const [, main] = props(el).children as ReactElement<Props>[];
    render(main);
    expect(screen.getByText('서비스 설정에서 영역을 켜세요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '서비스 설정' })).toHaveAttribute('href', '/settings');
  });
});

const renderSettings = (
  areas = [
    { slug: 'wallet', hidden: false },
    { slug: 'schedule', hidden: false },
  ],
) =>
  render(
    <PlatformShell>
      <ServiceSettings areas={areas} userName="가람" version="v817ef01" />
    </PlatformShell>,
  );

describe('ServiceSettings', () => {
  it('lists areas with visibility and order, the account and the footer', () => {
    renderSettings();
    expect(screen.getByRole('heading', { name: '서비스 설정' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '완료' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('switch', { name: '가계부' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('button', { name: '가계부 위로' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '일정 아래로' })).toBeDisabled();
    expect(screen.getByText('2개 보임')).toBeInTheDocument();
    expect(screen.getByText('카카오 · 가람')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '개인정보처리방침' })).toHaveAttribute(
      'href',
      '/privacy',
    );
    expect(screen.getByText(/v817ef01/)).toBeInTheDocument();
  });

  it('saves a new order right away', async () => {
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: '일정 위로' }));
    await waitFor(() => expect(m.saveAreaPref).toHaveBeenCalledWith(['schedule', 'wallet'], []));
    const names = [...document.querySelectorAll('.svc-row .ui-switch-row > span')].map(
      (e) => e.textContent,
    );
    expect(names).toEqual(['일정', '가계부']);
    fireEvent.click(screen.getByRole('button', { name: '일정 아래로' }));
    await waitFor(() =>
      expect(m.saveAreaPref).toHaveBeenLastCalledWith(['wallet', 'schedule'], []),
    );
  });

  it('hides an area but never the last visible one', async () => {
    renderSettings();
    fireEvent.click(screen.getByRole('switch', { name: '일정' }));
    await waitFor(() =>
      expect(m.saveAreaPref).toHaveBeenCalledWith(['wallet', 'schedule'], ['schedule']),
    );
    expect(screen.getByText('1개 보임')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '가계부' })).toBeDisabled();
    fireEvent.click(screen.getByRole('switch', { name: '일정' }));
    await waitFor(() =>
      expect(m.saveAreaPref).toHaveBeenLastCalledWith(['wallet', 'schedule'], []),
    );
  });

  it('rolls back and says why when saving fails', async () => {
    m.saveAreaPref.mockResolvedValue({ ok: false, error: '영역을 하나는 남겨주세요' });
    renderSettings();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '일정 위로' }));
    });
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('영역을 하나는 남겨주세요'),
    );
    const names = [...document.querySelectorAll('.svc-row .ui-switch-row > span')].map(
      (e) => e.textContent,
    );
    expect(names).toEqual(['가계부', '일정']);
  });

  it('applies rapid taps on top of each other and saves them in order, latest wins', async () => {
    const calls: [string[], string[]][] = [];
    let release!: () => void;
    m.saveAreaPref.mockImplementation(async (order: string[], hidden: string[]) => {
      calls.push([order, hidden]);
      // 첫 저장이 늦게 끝난다
      if (calls.length === 1) await new Promise<void>((r) => (release = r));
      return { ok: true, data: undefined };
    });
    renderSettings([
      { slug: 'wallet', hidden: false },
      { slug: 'schedule', hidden: false },
    ]);
    fireEvent.click(screen.getByRole('button', { name: '일정 위로' }));
    // 첫 저장이 서버에 가 있는 동안 두 번 더 - 같은 렌더 사이에, 앞 탭의 결과 위에 쌓여야 한다
    await waitFor(() => expect(calls).toHaveLength(1));
    act(() => {
      screen.getByRole('button', { name: '일정 아래로' }).click();
      screen.getByRole('switch', { name: '가계부' }).click();
    });
    const names = () =>
      [...document.querySelectorAll('.svc-row .ui-switch-row > span')].map((e) => e.textContent);
    expect(names()).toEqual(['가계부', '일정']);
    expect(screen.getByRole('switch', { name: '가계부' })).toHaveAttribute('aria-checked', 'false');
    await act(async () => release());
    await waitFor(() => expect(calls).toHaveLength(2));
    // 첫 저장이 끝난 뒤 줄 서 있던 것 중 가장 새 것 하나만 보낸다(가운데 상태는 건너뛴다)
    expect(calls).toEqual([
      [['schedule', 'wallet'], []],
      [['wallet', 'schedule'], ['wallet']],
    ]);
  });

  it('sends only the newest state for taps that pile up before saving starts', async () => {
    renderSettings();
    act(() => {
      screen.getByRole('button', { name: '일정 위로' }).click();
      screen.getByRole('switch', { name: '가계부' }).click();
    });
    await waitFor(() => expect(m.saveAreaPref).toHaveBeenCalledTimes(1));
    expect(m.saveAreaPref).toHaveBeenCalledWith(['schedule', 'wallet'], ['wallet']);
  });

  it('rolls back to the last confirmed state, not the previous tap', async () => {
    m.saveAreaPref
      .mockResolvedValueOnce({ ok: true, data: undefined })
      .mockResolvedValueOnce({ ok: false, error: '저장하지 못했습니다' });
    renderSettings();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '일정 위로' }));
    });
    await waitFor(() => expect(m.saveAreaPref).toHaveBeenCalledTimes(1));
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: '가계부' }));
    });
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('저장하지 못했습니다'),
    );
    const names = [...document.querySelectorAll('.svc-row .ui-switch-row > span')].map(
      (e) => e.textContent,
    );
    expect(names).toEqual(['일정', '가계부']);
    expect(screen.getByRole('switch', { name: '가계부' })).toHaveAttribute('aria-checked', 'true');
  });

  it('keeps the page when the notify state could not be read, with one line in the 알림 section', () => {
    render(
      <PlatformShell>
        <ServiceSettings areas={[{ slug: 'wallet', hidden: false }]} userName="가람" version={null} notify={null} />
      </PlatformShell>,
    );
    const section = screen.getByRole('heading', { name: '알림' }).closest('section') as HTMLElement;
    expect(section).toHaveTextContent('불러오지 못했습니다');
    expect(section.querySelector('[role="switch"]')).toBeNull();
    // 다른 섹션은 그대로 그린다
    expect(screen.getByRole('switch', { name: '가계부' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '완료' })).toHaveAttribute('href', '/');
  });

  it('draws no 알림 section when no notify state is given at all', () => {
    renderSettings();
    expect(screen.queryByRole('heading', { name: '알림' })).toBeNull();
  });

  it('uses a generic message for an empty error, and omits name and version', async () => {
    m.saveAreaPref.mockRejectedValue(new Error(''));
    render(
      <PlatformShell>
        <ServiceSettings
          areas={[{ slug: 'wallet', hidden: false }]}
          userName={null}
          version={null}
        />
      </PlatformShell>,
    );
    expect(screen.getByText('카카오')).toBeInTheDocument();
    expect(document.querySelector('.svc-foot .num')).toBeNull();
    // 위·아래가 둘 다 막혀 있으면 아무 일도 없다
    fireEvent.click(screen.getByRole('button', { name: '가계부 위로' }));
    expect(m.saveAreaPref).not.toHaveBeenCalled();
  });
});
