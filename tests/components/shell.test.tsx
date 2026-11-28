import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const nav = vi.hoisted(() => ({
  pathname: '/wallet',
  params: new URLSearchParams(),
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.params,
  useRouter: () => ({ push: nav.push, refresh: nav.refresh, replace: nav.replace }),
}));
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    onClick,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    onClick?: (e: React.MouseEvent) => void;
  }) => (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </a>
  ),
}));
vi.mock('@/lib/actions', () => ({
  addEntry: vi.fn(),
  updateEntry: vi.fn(),
  deleteEntry: vi.fn(),
  restoreEntry: vi.fn(),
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

import { AreaShell, useShellMonth } from '@/components/shell/AreaShell';
import { BottomNav } from '@/components/shell/BottomNav';
import { QuickBar } from '@/components/shell/QuickBar';
import { QuickProvider, useQuick, useRegisterQuick } from '@/components/shell/quick';
import { SettingsBar } from '@/components/shell/SettingsBar';
import { AreaError } from '@/components/shell/AreaError';
import { AreaTile } from '@/components/shell/AreaTile';
import { Wordmark } from '@/components/shell/Wordmark';
import { MONTH_COOKIE_SECONDS, rememberMonth } from '@/components/shell/month';
import { EntryProvider, type EntryContextData } from '@/components/EntryHost';
import { AREAS, SCHEDULE, WALLET, type Area } from '@/lib/areas';

const entry: EntryContextData = {
  categories: [{ id: 1, name: '식비', sort_order: 1, hue: 0, is_fallback: 0, hidden_at: null }],
  methods: [{ id: 1, name: '체크' }],
  order: [1],
  defaultMethodId: 1,
  budget: { ym: '2026-11', left: 100_000 },
};

function MonthProbe() {
  return <p data-testid="ym">{String(useShellMonth())}</p>;
}

/** 가계부 레이아웃이 그리는 모양: 셸 안에 기록 시트 호스트, 그 안에 화면 */
const wallet = (
  children: React.ReactNode = <MonthProbe />,
  initialYm = '2026-11',
  areas?: string[],
) => (
  <AreaShell areaSlug="wallet" areas={areas} initialYm={initialYm} todayYm="2026-11">
    <EntryProvider data={entry}>{children}</EntryProvider>
  </AreaShell>
);

beforeEach(() => {
  nav.pathname = '/wallet';
  nav.params = new URLSearchParams();
  nav.push.mockReset();
  nav.replace.mockReset();
  document.cookie = 'wm=; max-age=0; path=/';
});
afterEach(() => {
  vi.useRealTimers();
  document.body.className = '';
});

describe('AreaShell', () => {
  it('draws the area switch, month, gear, tab bar and [+] on a wallet tab', () => {
    render(wallet());
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '가계부, 영역 바꾸기' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2026년 11월, 월 바꾸기' })).toHaveTextContent(
      '11월',
    );
    // 이번 달이면 오늘이 없다
    expect(screen.queryByRole('button', { name: '오늘' })).toBeNull();
    expect(screen.getByRole('link', { name: '가계부 설정' })).toHaveAttribute(
      'href',
      '/wallet/settings',
    );
    expect(screen.getByRole('navigation', { name: '가계부 화면' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '요약' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('ym')).toHaveTextContent('2026-11');

    // [+]는 등록부의 키로 연다 - 셸은 가계부를 모른다
    fireEvent.click(screen.getByRole('button', { name: '생활비 기록' }));
    expect(screen.getByRole('dialog', { name: '11월 28일 (토)' })).toBeInTheDocument();
    expect(document.body).toHaveClass('sheet-open');
  });

  it('extends the month cookie on every area screen', () => {
    render(wallet());
    expect(document.cookie).toContain('wm=2026-11');
  });

  it('gives the loans tab the same [+]', () => {
    nav.pathname = '/wallet/loans';
    render(wallet('x'));
    expect(screen.getByRole('link', { name: '대출' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('button', { name: '생활비 기록' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('has no bars on settings', () => {
    nav.pathname = '/wallet/settings';
    render(wallet(<p>설정</p>));
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.getByText('설정')).toBeInTheDocument();
  });

  it('takes ?m= over the cookie month and keeps it through the cookie after the param goes away', () => {
    nav.params = new URLSearchParams('m=2026-09');
    const { rerender } = render(wallet());
    expect(screen.getByTestId('ym')).toHaveTextContent('2026-09');
    nav.params = new URLSearchParams();
    nav.pathname = '/wallet/plan';
    rerender(wallet());
    expect(screen.getByTestId('ym')).toHaveTextContent('2026-09');
    // 이번 달이 아니면 오늘이 나온다
    fireEvent.click(screen.getByRole('button', { name: '오늘' }));
    // 달을 바꾸는 것은 history를 쌓지 않는다
    expect(nav.replace).toHaveBeenCalledWith('/wallet/plan?m=2026-11');
    expect(nav.push).not.toHaveBeenCalled();
    expect(document.cookie).toContain('wm=2026-11');
  });

  // 쿠키가 1시간 지나 사라지면 서버는 이번 달을 그린다. 셸도 이번 달이어야 하고 옛 달을 되살리지 않는다
  it('follows the server to this month once the cookie expires', () => {
    nav.params = new URLSearchParams('m=2026-09');
    const { rerender } = render(wallet());
    expect(document.cookie).toContain('wm=2026-09');
    document.cookie = 'wm=; max-age=0; path=/';
    nav.params = new URLSearchParams();
    nav.pathname = '/wallet/log';
    rerender(wallet());
    expect(screen.getByTestId('ym')).toHaveTextContent('2026-11');
    expect(document.cookie).toContain('wm=2026-11');
    expect(screen.queryByRole('button', { name: '오늘' })).toBeNull();
  });

  it('carries the month on tabs, switch tiles and the settings 완료', () => {
    nav.params = new URLSearchParams('m=2026-09');
    render(wallet('x', '2026-11', ['wallet', 'schedule']));
    expect(screen.getByRole('link', { name: '기록' })).toHaveAttribute(
      'href',
      '/wallet/log?m=2026-09',
    );
    expect(screen.getByRole('link', { name: '요약' })).toHaveAttribute('href', '/wallet?m=2026-09');
    fireEvent.click(screen.getByRole('button', { name: '가계부, 영역 바꾸기' }));
    expect(screen.getByRole('link', { name: '일정' })).toHaveAttribute(
      'href',
      '/schedule?m=2026-09',
    );
  });

  it('returns from area settings to the month being viewed', () => {
    nav.pathname = '/wallet/settings';
    nav.params = new URLSearchParams('m=2026-09');
    render(wallet(<SettingsBar title="가계부 설정" />));
    expect(screen.getByRole('link', { name: '완료' })).toHaveAttribute('href', '/wallet?m=2026-09');
  });

  it('reads the server month while hydrating when the browser has no cookie', () => {
    render(wallet(undefined, '2026-10'));
    // 하이드레이션이 끝나면 브라우저의 쿠키(없음 → 이번 달)를 따른다
    expect(screen.getByTestId('ym')).toHaveTextContent('2026-11');
  });

  it('ignores a malformed ?m=', () => {
    nav.params = new URLSearchParams('m=2026-13');
    render(wallet());
    expect(screen.getByTestId('ym')).toHaveTextContent('2026-11');
  });

  it('shows the year when it is not this year', () => {
    nav.params = new URLSearchParams('m=2025-03');
    render(wallet('x'));
    expect(screen.getByRole('button', { name: '2025년 3월, 월 바꾸기' })).toHaveTextContent(
      '2025년 3월',
    );
  });

  it('draws no bottom nav for a one-tab area and no month outside a month axis', () => {
    nav.pathname = '/schedule';
    const { unmount } = render(
      <AreaShell areaSlug="schedule" initialYm="2026-11" todayYm="2026-11">
        <MonthProbe />
      </AreaShell>,
    );
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(document.querySelector('.area-body')).toHaveClass('is-navless');
    expect(screen.getByRole('link', { name: '일정 설정' })).toBeInTheDocument();
    unmount();
  });

  it('falls back to the first area for an unknown slug', () => {
    render(
      <AreaShell areaSlug="nope" initialYm="2026-11" todayYm="2026-11">
        x
      </AreaShell>,
    );
    expect(screen.getByRole('navigation', { name: '가계부 화면' })).toBeInTheDocument();
  });
});

describe('area contract slots', () => {
  // 표에 영역을 하나 더하면 셸이 그대로 따라오는가 - 셸을 고치지 않는다
  const NOTES: Area = {
    slug: 'notes',
    name: '메모',
    icon: 'list',
    hue: 'a4',
    axis: 'none',
    tabs: [{ seg: '', label: '메모', icon: 'list' }],
    quick: { label: '메모 추가', sheet: 'note' },
    summary: false,
    settings: false,
  };

  function NoteHost({ children }: { children: React.ReactNode }) {
    const opened = vi.fn();
    useRegisterQuick('note', opened);
    return <>{children}</>;
  }

  it('turns a one-tab area with a quick action into a bottom quick bar, with no gear or month', () => {
    AREAS.push(NOTES);
    try {
      nav.pathname = '/notes';
      render(
        <AreaShell areaSlug="notes" initialYm="2026-11" todayYm="2026-11">
          <NoteHost>
            <MonthProbe />
          </NoteHost>
        </AreaShell>,
      );
      expect(screen.queryByRole('navigation')).toBeNull();
      expect(screen.queryByRole('button', { name: /월 바꾸기/ })).toBeNull();
      expect(screen.queryByRole('link', { name: /설정/ })).toBeNull();
      expect(screen.getByTestId('ym')).toHaveTextContent('null');
      expect(screen.getByRole('button', { name: '메모 추가' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '메모 추가' }));
      // 스위치 시트에 표의 새 영역이 보인다
      fireEvent.click(screen.getByRole('button', { name: '메모, 영역 바꾸기' }));
      expect(screen.getByRole('link', { name: '메모' })).toHaveAttribute('aria-current', 'page');
    } finally {
      AREAS.pop();
    }
  });
});

describe('area switch sheet', () => {
  it('offers home, the areas in service order, and the order settings', () => {
    render(wallet('x', '2026-11', ['schedule', 'wallet']));
    fireEvent.click(screen.getByRole('button', { name: '가계부, 영역 바꾸기' }));
    expect(screen.getByRole('dialog', { name: '이동' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /home/ })).toHaveAttribute('href', '/');
    const tiles = [...document.querySelectorAll('.ui-switch-tile')].map((a) => a.textContent);
    expect(tiles).toEqual(['일정', '가계부']);
    expect(screen.getByRole('link', { name: '가계부' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '서비스 설정 ›' })).toHaveAttribute(
      'href',
      '/settings',
    );
    fireEvent.click(screen.getByRole('link', { name: '일정' }));
    expect(screen.getByRole('link', { name: '일정' })).toHaveAttribute(
      'href',
      '/schedule?m=2026-11',
    );
  });

  it('keeps the current area visible even when it is hidden in service settings', () => {
    render(wallet('x', '2026-11', ['schedule']));
    fireEvent.click(screen.getByRole('button', { name: '가계부, 영역 바꾸기' }));
    const tiles = [...document.querySelectorAll('.ui-switch-tile')].map((a) => a.textContent);
    expect(tiles).toEqual(['일정', '가계부']);
  });
});

describe('month picker', () => {
  it('picks a month from the year grid, replacing the page after the sheet closes', async () => {
    render(wallet('x'));
    fireEvent.click(screen.getByRole('button', { name: '2026년 11월, 월 바꾸기' }));
    expect(screen.getByRole('dialog', { name: '월 선택' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '11월' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '이전 해' }));
    expect(screen.getByText('2025')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '11월' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: '다음 해' }));
    fireEvent.click(screen.getByRole('button', { name: '다음 해' }));
    fireEvent.click(screen.getByRole('button', { name: '2월' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/wallet?m=2027-02'));
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('reopens at the viewed year', () => {
    vi.useFakeTimers();
    render(wallet('x'));
    fireEvent.click(screen.getByRole('button', { name: '2026년 11월, 월 바꾸기' }));
    fireEvent.click(screen.getByRole('button', { name: '이전 해' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByRole('button', { name: '2026년 11월, 월 바꾸기' }));
    expect(screen.getByText('2026')).toBeInTheDocument();
  });

  it('draws a line under the bar once the page scrolls', () => {
    let cb: (e: { isIntersecting: boolean }[]) => void = () => {};
    const disconnect = vi.fn();
    class IO {
      constructor(f: typeof cb) {
        cb = f;
      }
      observe() {}
      disconnect = disconnect;
    }
    vi.stubGlobal('IntersectionObserver', IO);
    const { unmount } = render(wallet('x'));
    act(() => cb([{ isIntersecting: false }]));
    expect(screen.getByRole('banner')).toHaveClass('is-scrolled');
    act(() => cb([{ isIntersecting: true }]));
    expect(screen.getByRole('banner')).not.toHaveClass('is-scrolled');
    unmount();
    expect(disconnect).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('BottomNav', () => {
  it('marks the tapped tab active before the route changes', () => {
    const { rerender } = render(<BottomNav area={WALLET} />);
    expect(screen.queryByRole('button')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: '계획' }));
    expect(screen.getByRole('link', { name: '계획' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '요약' })).not.toHaveAttribute('aria-current');
    nav.pathname = '/wallet/plan';
    rerender(<BottomNav area={WALLET} />);
    expect(screen.getByRole('link', { name: '계획' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('link', { name: '계획' }));
    expect(screen.getByRole('link', { name: '계획' })).toHaveAttribute('aria-current', 'page');
  });

  it('places [+] in the middle', () => {
    const onQuick = vi.fn();
    render(<BottomNav area={WALLET} onQuick={onQuick} />);
    const items = [...document.querySelectorAll('.ui-nav-in > *')].map(
      (e) => e.textContent || e.className,
    );
    expect(items).toEqual(['요약', '기록', 'ui-nav-plus', '계획', '대출']);
    fireEvent.click(screen.getByRole('button', { name: '생활비 기록' }));
    expect(onQuick).toHaveBeenCalled();
  });

  it('never shows [+] for an area without quick', () => {
    render(<BottomNav area={SCHEDULE} onQuick={() => {}} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('quick registry and quick bar', () => {
  function Host({ k, fn }: { k: string; fn: () => void }) {
    useRegisterQuick(k, fn);
    return null;
  }

  it('opens the registered sheet by key and forgets it on unmount', () => {
    const fn = vi.fn();
    function Opener() {
      const q = useQuick();
      return <button onClick={() => q.open('entry')}>열기</button>;
    }
    const { rerender } = render(
      <QuickProvider>
        <Host k="entry" fn={fn} />
        <Opener />
      </QuickProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '열기' }));
    expect(fn).toHaveBeenCalledTimes(1);
    rerender(
      <QuickProvider>
        <Opener />
      </QuickProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '열기' }));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('keeps a newer registration when an older one unregisters', () => {
    const a = vi.fn();
    const b = vi.fn();
    function Opener() {
      const q = useQuick();
      return <button onClick={() => q.open('k')}>열기</button>;
    }
    const { rerender } = render(
      <QuickProvider>
        <Host k="k" fn={a} />
        <Opener />
      </QuickProvider>,
    );
    rerender(
      <QuickProvider>
        <Host k="k" fn={b} />
        <Opener />
      </QuickProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '열기' }));
    expect(b).toHaveBeenCalled();
    expect(a).not.toHaveBeenCalled();
  });

  it('is a no-op outside the provider', () => {
    function Opener() {
      const q = useQuick();
      useRegisterQuick('x', () => {});
      return <button onClick={() => q.open('x')}>열기</button>;
    }
    render(<Opener />);
    fireEvent.click(screen.getByRole('button', { name: '열기' }));
  });

  it('shows up to three actions, the first one primary, and nothing when empty', () => {
    const fns = { a: vi.fn(), b: vi.fn() };
    const { container, rerender } = render(
      <QuickProvider>
        <Host k="a" fn={fns.a} />
        <Host k="b" fn={fns.b} />
        <QuickBar
          actions={[
            { label: '하나', sheet: 'a' },
            { label: '둘', sheet: 'b' },
            { label: '셋', sheet: 'c' },
            { label: '넷', sheet: 'd' },
          ]}
        />
      </QuickProvider>,
    );
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['하나', '둘', '셋']);
    expect(buttons[0]).toHaveClass('is-primary');
    expect(buttons[1]).toHaveClass('is-secondary');
    // 셋이면 글자만 - 좁은 칸에서 아이콘 + 글자가 두 줄로 꺾인다
    expect(container.querySelector('.ui-quickbar svg')).toBeNull();
    fireEvent.click(buttons[1]);
    expect(fns.b).toHaveBeenCalled();
    rerender(<QuickBar actions={[]} />);
    expect(container.querySelector('.ui-quickbar')).toBeNull();
  });
});

describe('platform pieces', () => {
  it('draws area tiles in the area hue', () => {
    const { container } = render(<AreaTile area={WALLET} size={52} current />);
    expect(container.firstChild).toHaveClass('ui-areatile', 'a1', 'is-52', 'is-current');
  });

  it('draws the wordmark with its dot', () => {
    const { container } = render(<Wordmark size={36} as="h1" />);
    expect(screen.getByRole('heading', { name: 'home' })).toHaveClass('ui-wordmark', 'is-36');
    expect(container.querySelector('i')).toHaveAttribute('aria-hidden', 'true');
  });

  it('returns area settings to the area and service settings to the hub', () => {
    nav.pathname = '/schedule/settings';
    const { unmount } = render(<SettingsBar title="일정 설정" />);
    expect(screen.getByRole('heading', { name: '일정 설정' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '완료' })).toHaveAttribute('href', '/schedule');
    unmount();
    nav.pathname = '/settings';
    render(<SettingsBar title="서비스 설정" />);
    expect(screen.getByRole('link', { name: '완료' })).toHaveAttribute('href', '/');
  });

  it('offers a retry on errors', () => {
    const retry = vi.fn();
    render(<AreaError retry={retry} />);
    expect(screen.getByText('불러오지 못했습니다')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(retry).toHaveBeenCalled();
  });

  it('re-reads the screen when the app comes back on a new day', () => {
    nav.refresh.mockReset();
    clock.ymd = '2026-11-28';
    render(wallet('x'));
    fireEvent(document, new Event('visibilitychange'));
    expect(nav.refresh).not.toHaveBeenCalled();
    clock.ymd = '2026-11-29';
    // 가려진 동안에는 다시 읽지 않는다
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    fireEvent(document, new Event('visibilitychange'));
    expect(nav.refresh).not.toHaveBeenCalled();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    fireEvent(window, new Event('focus'));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    fireEvent(window, new Event('focus'));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    clock.ymd = '2026-11-28';
  });

  it('remembers the month for one hour', () => {
    expect(MONTH_COOKIE_SECONDS).toBe(3600);
    rememberMonth('2026-07');
    expect(document.cookie).toContain('wm=2026-07');
  });

  it('marks the month cookie secure over https only', () => {
    const writes: string[] = [];
    const spy = vi.spyOn(document, 'cookie', 'set').mockImplementation((v: string) => {
      writes.push(v);
    });
    rememberMonth('2026-07');
    expect(writes[0]).not.toContain('secure');
    vi.stubGlobal('location', { ...window.location, protocol: 'https:' });
    rememberMonth('2026-08');
    expect(writes[1]).toMatch(/; secure$/);
    vi.unstubAllGlobals();
    spy.mockRestore();
  });
});
