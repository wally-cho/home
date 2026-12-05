import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, refresh: nav.refresh, replace: nav.replace }),
  usePathname: () => '/schedule',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ScheduleScreen, type ScheduleData } from '@/components/ScheduleScreen';
import { ToastProvider } from '@/components/ui/Toast';
import type { EventRow, SourceRow } from '@/lib/calendar';

const src = (id: number, owner: string, over: Partial<SourceRow> = {}): SourceRow => ({
  id,
  owner,
  provider: 'google',
  account: `${owner}@x.com`,
  color: id === 1 ? '#5b8def' : '#c98ba0',
  synced_at: null,
  synced_year: '2026',
  sync_error: null,
  connected: 1,
  status: 'ok',
  ...over,
});

const ev = (id: number, sourceId: number, over: Partial<EventRow> = {}): EventRow => ({
  id,
  source_id: sourceId,
  owner: sourceId === 1 ? '가람' : '나래',
  color: sourceId === 1 ? '#5b8def' : '#c98ba0',
  title: `일정${id}`,
  starts_on: '2026-11-28',
  ends_on: '2026-11-28',
  starts_at: '10:30:00',
  ends_at: '11:30:00',
  location: null,
  ...over,
});

const dentist = ev(1, 1, { title: '치과', location: '역 앞' });
const party = ev(2, 2, { title: '결혼식', starts_at: null, ends_at: null });
const dinner = ev(3, 1, { title: '저녁', starts_on: '2026-11-30', ends_on: '2026-11-30' });
const trip = ev(4, 2, {
  title: '여행',
  starts_on: '2026-11-20',
  ends_on: '2026-12-03',
  starts_at: null,
  ends_at: null,
});
const old = ev(5, 1, { title: '지난 일', starts_on: '2026-11-03', ends_on: '2026-11-03' });

const byDay = (list: EventRow[]) => {
  const out: Record<number, EventRow[]> = {};
  for (const e of list) {
    const s = Math.max(1, e.starts_on < '2026-11-01' ? 1 : Number(e.starts_on.slice(8)));
    const t = e.ends_on > '2026-11-30' ? 30 : Number(e.ends_on.slice(8));
    for (let d = s; d <= t; d++) (out[d] ??= []).push(e);
  }
  return out;
};

const props = (over: Partial<ScheduleData> = {}): ScheduleData => ({
  ym: '2026-11',
  todayYmd: '2026-11-28',
  sources: [src(1, '가람'), src(2, '나래')],
  byDay: byDay([dentist, party, dinner, trip, old]),
  ...over,
});

const renderScreen = (p: ScheduleData) =>
  render(
    <ToastProvider>
      <ScheduleScreen {...p} />
    </ToastProvider>,
  );

const days = () =>
  [...document.querySelectorAll('.sch-day-head')].map((h) => h.textContent?.replace(/\s+/g, ' '));

beforeEach(() => {
  nav.push.mockReset();
  nav.refresh.mockReset();
  nav.replace.mockReset();
  document.cookie = 'wm=; max-age=0; path=/';
});

describe('ScheduleScreen agenda', () => {
  it('lists every event the grid dots count, from the selected day to month end', () => {
    renderScreen(props());
    // 여행은 20일 ~ 12/3이라 29·30일에도 나온다. 점 개수와 목록 건수가 같다
    expect(days()).toEqual(['28일 (토) · 오늘3건', '29일 (일)1건', '30일 (월)2건']);
    for (const d of [28, 29, 30]) {
      const cell = screen.getByRole('button', { name: new RegExp(`^11월 ${d}일`) });
      const head = days().find((h) => h?.startsWith(`${d}일`));
      expect(head).toContain(`${cell.querySelectorAll('.sch-dots i').length}건`);
    }
    const today = document.querySelectorAll('.sch-day')[0] as HTMLElement;
    expect(within(today).getByText('여행')).toBeInTheDocument();
    expect(within(today).getByText('나래 · ~ 12/3')).toBeInTheDocument();
    expect(within(today).getByText('가람 · 역 앞')).toBeInTheDocument();
    expect(within(today).getByText('10:30')).toBeInTheDocument();
    // 종일 일정은 이어지는 날에도 종일이다(허브와 같은 말)
    expect(within(today).getAllByText('종일')).toHaveLength(2);
    expect(within(today).queryByText('계속')).toBeNull();
  });

  it('calls a timed event that started earlier 계속', () => {
    const night = ev(6, 1, {
      title: '야간 근무',
      starts_on: '2026-11-27',
      ends_on: '2026-11-28',
      starts_at: '22:00:00',
      ends_at: '06:00:00',
    });
    renderScreen(props({ byDay: byDay([night]) }));
    const today = document.querySelectorAll('.sch-day')[0] as HTMLElement;
    expect(within(today).getByText('계속')).toBeInTheDocument();
    expect(within(today).getByText('가람 · ~ 11/28')).toBeInTheDocument();
  });

  it('restarts the list at the tapped day and keeps an empty selected day', () => {
    renderScreen(props());
    fireEvent.click(screen.getByRole('button', { name: /^11월 29일 일요일/ }));
    expect(days()).toEqual(['29일 (일)1건', '30일 (월)2건']);
    fireEvent.click(screen.getByRole('button', { name: /^11월 2일 월요일/ }));
    const heads = days();
    expect(heads[0]).toBe('2일 (월)');
    expect(screen.getAllByText('일정 없음')).toHaveLength(1);
    // 지난 날짜는 목록과 격자 둘 다 흐리게
    expect(document.querySelector('.sch-day')).toHaveClass('is-past');
    expect(screen.getByRole('button', { name: /^11월 2일/ })).toHaveClass('is-past');
    expect(screen.getByRole('button', { name: /^11월 29일/ })).not.toHaveClass('is-past');
    expect(heads).toContain('3일 (화)1건');
    expect(heads).toContain('20일 (금)1건');
    expect(heads).toContain('21일 (토)1건');
  });

  it('brings the restarted list into view after a tap', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderScreen(props());
    fireEvent.click(screen.getByRole('button', { name: /^11월 29일 일요일/ }));
    await waitFor(() =>
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' }),
    );
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it('starts at day 1 in another month and resets when the month changes', () => {
    const { rerender } = renderScreen(props({ ym: '2026-12', byDay: {} }));
    expect(days()).toEqual(['1일 (화)']);
    rerender(
      <ToastProvider>
        <ScheduleScreen {...props()} />
      </ToastProvider>,
    );
    expect(days()[0]).toBe('28일 (토) · 오늘3건');
  });

  it('labels cells with their event count and caps dots at three', () => {
    const many = [1, 2, 3, 4].map((i) =>
      ev(10 + i, 1, { starts_on: '2026-11-05', ends_on: '2026-11-05' }),
    );
    renderScreen(props({ byDay: byDay(many) }));
    const cell = screen.getByRole('button', { name: '11월 5일 목요일, 일정 4건' });
    expect(cell.querySelectorAll('.sch-dots i')).toHaveLength(3);
    expect(screen.getByRole('button', { name: '11월 6일 금요일' })).toBeInTheDocument();
  });
});

describe('ScheduleScreen filter chips', () => {
  it('filters grid and list by person and drops owner names when one is chosen', () => {
    renderScreen(props());
    const group = screen.getByRole('group', { name: '사람' });
    fireEvent.click(within(group).getByRole('button', { name: '가람' }));
    expect(days()).toEqual(['28일 (토) · 오늘1건', '30일 (월)1건']);
    expect(screen.getByText('역 앞')).toBeInTheDocument();
    expect(screen.queryByText('결혼식')).toBeNull();
    expect(
      screen.getByRole('button', { name: /^11월 28일 토요일/ }).querySelectorAll('.sch-dots i'),
    ).toHaveLength(1);
    fireEvent.click(within(group).getByRole('button', { name: '전체' }));
    expect(screen.getByText('결혼식')).toBeInTheDocument();
  });

  it('hides chips and owner names with a single source', () => {
    renderScreen(props({ sources: [src(1, '가람')], byDay: byDay([dentist]) }));
    expect(screen.queryByRole('group', { name: '사람' })).toBeNull();
    expect(screen.getByText('역 앞')).toBeInTheDocument();
  });
});

describe('ScheduleScreen disconnected state', () => {
  const cut = src(2, '나래', { connected: 0, status: 'disconnected' });

  it('keeps a cut source visible but faded, with one reconnect warning', () => {
    renderScreen(props({ sources: [src(1, '가람'), cut] }));
    const chip = screen.getByRole('button', { name: '나래 끊김' });
    expect(chip.querySelector('i')).toHaveStyle({ background: '#c98ba073' });
    expect(screen.getByText('결혼식').closest('.sch-ev')).toHaveClass('is-off');
    expect(
      screen.getByRole('button', { name: /^11월 28일 토요일/ }).querySelector('.is-off'),
    ).not.toBeNull();
    const warn = screen.getByRole('alert');
    expect(warn).toHaveTextContent('나래 연결이 끊겼습니다');
    expect(within(warn).getByRole('link', { name: '다시 연결' })).toHaveAttribute(
      'href',
      '/schedule/settings',
    );
    // 동기화 줄은 붙어 있는 사람만
    expect(document.querySelector('.ui-sync')).toHaveTextContent('가람 아직 안 가져옴');
  });

  it('drops the sync line when everyone is cut and joins the names', () => {
    renderScreen(props({ sources: [src(1, '가람', { status: 'disconnected' }), cut] }));
    expect(document.querySelector('.ui-sync')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('가람 · 나래 연결이 끊겼습니다');
  });

  it('shows a sync error as is', () => {
    renderScreen(
      props({
        sources: [src(1, '가람', { status: 'error', sync_error: '토큰 만료' }), src(2, '나래')],
      }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('가람 · 토큰 만료');
  });

  it('offers to connect when there are no sources', () => {
    renderScreen(props({ sources: [], byDay: {} }));
    expect(screen.getByText('연결한 캘린더가 없습니다')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '캘린더 연결' })).toHaveAttribute(
      'href',
      '/schedule/settings',
    );
    expect(document.querySelector('.sch-agenda')).toBeNull();
  });
});

describe('ScheduleScreen refresh', () => {
  it('spins while the server syncs on open', () => {
    renderScreen(props({ syncing: true }));
    const btn = screen.getByRole('button', { name: '지금 가져오기' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-busy', 'true');
  });

  it('posts a sync for the viewed month and refreshes', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    renderScreen(props({ ym: '2027-01', byDay: {} }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '지금 가져오기' }));
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/calendar/sync', { method: 'POST' });
    expect(document.cookie).toContain('wm=2027-01');
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    vi.unstubAllGlobals();
  });

  it('tells when the sync fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    renderScreen(props());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '지금 가져오기' }));
    });
    expect(await screen.findByText('가져오지 못했습니다')).toBeInTheDocument();
    expect(nav.refresh).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('swipes to the next month', () => {
    renderScreen(props());
    const grid = document.querySelector('.ui-month') as HTMLElement;
    fireEvent.touchStart(grid, { touches: [{ clientX: 200, clientY: 100 }] });
    fireEvent.touchEnd(grid, { changedTouches: [{ clientX: 100, clientY: 105 }] });
    // 달 넘기기는 기록을 쌓지 않는다
    expect(nav.replace).toHaveBeenCalledWith('/schedule?m=2026-12');
    expect(nav.push).not.toHaveBeenCalled();
    expect(document.cookie).toContain('wm=2026-12');
  });
});

describe('ScheduleScreen birthday filter', () => {
  // 15일은 생일만 있는 날, 30일은 생일과 다른 일정이 섞인 날
  const garamBd = ev(20, 1, { title: '가람 생일', starts_on: '2026-11-15', ends_on: '2026-11-15' });
  const naraeBd = ev(21, 2, {
    title: '나래 생일파티',
    starts_on: '2026-11-30',
    ends_on: '2026-11-30',
  });
  const withBd = () => byDay([dentist, party, dinner, trip, old, garamBd, naraeBd]);
  const chip = () => screen.getByRole('button', { name: '생일 빼고' });
  const cell = (re: RegExp) => screen.getByRole('button', { name: re });

  beforeEach(() => {
    document.cookie = 'sbh=; max-age=0; path=/';
  });

  it('draws no chip in a month without birthdays, even when it is on', () => {
    document.cookie = 'sbh=1; path=/';
    renderScreen(props({ hideBirthdays: true }));
    expect(screen.queryByRole('button', { name: '생일 빼고' })).toBeNull();
    expect(screen.getByRole('group', { name: '사람' })).toBeInTheDocument();
    expect(days()).toEqual(['28일 (토) · 오늘3건', '29일 (일)1건', '30일 (월)2건']);
  });

  it('draws nothing above the grid with one source and no birthdays', () => {
    renderScreen(props({ sources: [src(1, '가람')], byDay: byDay([dentist]) }));
    expect(document.querySelector('.sch-filters')).toBeNull();
  });

  it('shows everything with an unpressed chip and no count while off', () => {
    renderScreen(props({ byDay: withBd() }));
    expect(chip()).toHaveAttribute('aria-pressed', 'false');
    expect(chip().querySelector('.num')).toBeNull();
    expect(chip()).not.toHaveAttribute('aria-describedby');
    // 사람 묶음 밖에 있다
    expect(within(screen.getByRole('group', { name: '사람' })).queryByText('생일 빼고')).toBeNull();
    expect(days()).toEqual(['28일 (토) · 오늘3건', '29일 (일)1건', '30일 (월)3건']);
    expect(cell(/^11월 15일 일요일/)).toHaveAccessibleName('11월 15일 일요일, 일정 1건');
    expect(screen.getByText('나래 생일파티')).toBeInTheDocument();
  });

  it('drops birthdays from dots, cell labels, list and day heads at once', () => {
    renderScreen(props({ byDay: withBd() }));
    fireEvent.click(chip());
    expect(chip()).toHaveAttribute('aria-pressed', 'true');
    expect(chip()).toHaveTextContent('생일 빼고2');
    expect(document.cookie).toContain('sbh=1');
    expect(chip()).toHaveAccessibleDescription('2건 숨김');
    // 설명은 버튼에만 붙는다. 낭독기가 버튼 다음에 따로 한 번 더 읽지 않게 숨겨 둔다
    expect(screen.queryByText('2건 숨김', { ignore: '[hidden]' })).toBeNull();

    expect(days()).toEqual(['28일 (토) · 오늘3건', '29일 (일)1건', '30일 (월)2건']);
    expect(screen.queryByText('나래 생일파티')).toBeNull();
    const fifteen = cell(/^11월 15일 일요일/);
    expect(fifteen).toHaveAccessibleName('11월 15일 일요일');
    expect(fifteen.querySelector('.sch-dots')).toBeNull();
    expect(cell(/^11월 30일 월요일/).querySelectorAll('.sch-dots i')).toHaveLength(2);
    // 생일만 있던 날을 고르면 빈 날이다
    fireEvent.click(fifteen);
    expect(days()[0]).toBe('15일 (일)');
    expect(
      within(document.querySelector('.sch-day') as HTMLElement).getByText('일정 없음'),
    ).toBeInTheDocument();
  });

  it('turns back on a second tap and removes the cookie', () => {
    renderScreen(props({ byDay: withBd() }));
    fireEvent.click(chip());
    fireEvent.click(chip());
    expect(chip()).toHaveAttribute('aria-pressed', 'false');
    expect(chip().querySelector('.num')).toBeNull();
    expect(document.cookie).not.toContain('sbh=');
    expect(screen.getByText('나래 생일파티')).toBeInTheDocument();
  });

  it('counts only the chosen person and keeps the chip when people change', () => {
    renderScreen(props({ byDay: withBd() }));
    const group = screen.getByRole('group', { name: '사람' });
    fireEvent.click(chip());
    fireEvent.click(within(group).getByRole('button', { name: '가람' }));
    expect(chip()).toHaveTextContent('생일 빼고1');
    fireEvent.click(within(group).getByRole('button', { name: '나래' }));
    expect(chip()).toHaveTextContent('생일 빼고1');
    expect(days()).toEqual(['28일 (토) · 오늘2건', '29일 (일)1건', '30일 (월)1건']);
  });

  it('shows a pressed chip without a count when the chosen person has no birthday', () => {
    renderScreen(props({ byDay: byDay([dentist, naraeBd]) }));
    fireEvent.click(
      within(screen.getByRole('group', { name: '사람' })).getByRole('button', { name: '가람' }),
    );
    // 있음은 달 전체로 센다 - 가람만 봐도 칩은 그대로다
    fireEvent.click(chip());
    expect(chip()).toHaveAttribute('aria-pressed', 'true');
    expect(chip().querySelector('.num')).toBeNull();
    expect(chip()).not.toHaveAttribute('aria-describedby');
    expect(chip()).not.toHaveAccessibleDescription();
    expect(screen.queryByText(/건 숨김/)).toBeNull();
  });

  it('drops a multi-day birthday from every day it spans and counts it once', () => {
    const trip3 = ev(22, 2, {
      title: '나래 생일 여행',
      starts_on: '2026-11-10',
      ends_on: '2026-11-12',
      starts_at: null,
      ends_at: null,
    });
    renderScreen(props({ byDay: byDay([dentist, trip3]) }));
    fireEvent.click(chip());
    expect(chip()).toHaveTextContent('생일 빼고1');
    for (const d of ['10일 화요일', '11일 수요일', '12일 목요일']) {
      expect(cell(new RegExp(`^11월 ${d}`))).toHaveAccessibleName(`11월 ${d}`);
    }
  });

  it('shows the chip alone, at the right, with a single source', () => {
    renderScreen(props({ sources: [src(1, '가람')], byDay: byDay([dentist, garamBd]) }));
    expect(screen.queryByRole('group', { name: '사람' })).toBeNull();
    expect(chip().closest('.sch-filters')).not.toBeNull();
    expect(chip()).toHaveClass('ui-chipbtn', 'sch-bday');
  });

  it('draws the first render already filtered from the server value', async () => {
    // 서버가 그린 HTML(하이드레이션 전)은 prop을 쓴다. 쿠키가 없어도 서버가 읽은 값이다
    const { renderToString } = await import('react-dom/server');
    const html = renderToString(
      <ToastProvider>
        <ScheduleScreen {...props({ byDay: withBd(), hideBirthdays: true })} />
      </ToastProvider>,
    );
    expect(html).toContain('aria-pressed="true"');
    expect(html).not.toContain('나래 생일파티');
    // 브라우저에서는 같은 쿠키가 있으므로 첫 렌더부터 뺀 모양이다
    document.cookie = 'sbh=1; path=/';
    renderScreen(props({ byDay: withBd(), hideBirthdays: true }));
    expect(chip()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('나래 생일파티')).toBeNull();
  });

  it('keeps the choice across months and a remount with a stale server value', () => {
    const { rerender, unmount } = renderScreen(props({ byDay: withBd() }));
    fireEvent.click(chip());
    rerender(
      <ToastProvider>
        <ScheduleScreen {...props({ ym: '2026-12', byDay: withBd() })} />
      </ToastProvider>,
    );
    expect(chip()).toHaveAttribute('aria-pressed', 'true');
    // 동기화가 끝나 Suspense가 갈아끼운 화면은 요청 시작 때의 값(false)을 받는다. 쿠키가 이긴다
    unmount();
    renderScreen(props({ byDay: withBd(), hideBirthdays: false }));
    expect(chip()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('나래 생일파티')).toBeNull();
  });
});
