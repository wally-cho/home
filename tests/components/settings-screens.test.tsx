import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const m = vi.hoisted(() => ({
  replace: vi.fn(),
  saveCategory: vi.fn(),
  moveCategory: vi.fn(),
  saveMethod: vi.fn(),
  deleteMethod: vi.fn(),
  moveMethod: vi.fn(),
  renameCalendar: vi.fn(),
  disconnectCalendar: vi.fn(),
  connectNaver: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: m.replace }),
  usePathname: () => '/schedule/settings',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/actions', () => ({
  saveCategory: m.saveCategory,
  moveCategory: m.moveCategory,
  saveMethod: m.saveMethod,
  deleteMethod: m.deleteMethod,
  moveMethod: m.moveMethod,
  renameCalendar: m.renameCalendar,
  disconnectCalendar: m.disconnectCalendar,
  connectNaver: m.connectNaver,
}));

import { SettingsScreen, eul, type SettingsData } from '@/components/SettingsScreen';
import { ScheduleSettingsScreen } from '@/components/ScheduleSettingsScreen';
import { ToastProvider } from '@/components/ui/Toast';
import type { CategoryRow } from '@/lib/types';
import type { SourceRow } from '@/lib/calendar';

const OK = { ok: true, data: undefined };
const FAIL = (error: string) => ({ ok: false, error });

const cat = (
  id: number,
  name: string,
  hue: number,
  over: Partial<CategoryRow> = {},
): CategoryRow => ({
  id,
  name,
  sort_order: id * 10,
  hue,
  is_fallback: 0,
  hidden_at: null,
  ...over,
});

const walletProps = (): SettingsData => ({
  categories: [
    cat(1, '식비', 0),
    cat(2, '카페·간식', 1),
    cat(3, '반려동물', 7, { hidden_at: new Date('2026-10-01') }),
    cat(9, '기타', 6, { is_fallback: 1, sort_order: 999 }),
  ],
  methods: [
    { id: 1, name: '신용', groups: ['생활비 고정', '현금'] },
    { id: 2, name: '체크', groups: [] },
  ],
});

const wrap = (ui: React.ReactNode) => render(<ToastProvider>{ui}</ToastProvider>);

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  for (const k of [
    'saveCategory',
    'moveCategory',
    'saveMethod',
    'deleteMethod',
    'moveMethod',
    'renameCalendar',
    'disconnectCalendar',
    'connectNaver',
  ] as const) {
    m[k].mockResolvedValue(OK);
  }
});

describe('eul', () => {
  it('picks the object particle by the last syllable', () => {
    expect(eul('식비')).toBe('를');
    expect(eul('반려동물')).toBe('을');
    expect(eul('Visa')).toBe('을');
  });
});

describe('wallet settings list', () => {
  it('shows badges, hidden state and the fallback without order buttons', () => {
    wrap(<SettingsScreen {...walletProps()} />);
    expect(screen.getByRole('heading', { name: '가계부 설정' })).toBeInTheDocument();
    expect(screen.getByText('4개 · 1개 숨김')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /^반려동물\s*숨김$/ }).closest('.set-row'),
    ).toHaveClass('is-off');
    expect(screen.getByRole('button', { name: /^기타\s*숨길 수 없음$/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '기타 위로' })).toBeNull();
    expect(screen.getByRole('button', { name: '식비 위로' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '반려동물 아래로' })).toBeDisabled();
    expect(document.querySelector('.ui-badge.c7')).toHaveTextContent('반');
    // 이번 달 금액은 설정에 두지 않는다
    expect(screen.queryByText(/이번 달/)).toBeNull();
    expect(screen.getByRole('button', { name: /^신용\s*생활비 고정 · 현금$/ })).toBeInTheDocument();
    expect(screen.getByText('2개')).toBeInTheDocument();
  });

  it('moves categories and methods, reporting a failure', async () => {
    wrap(<SettingsScreen {...walletProps()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '카페·간식 위로' }));
    });
    expect(m.moveCategory).toHaveBeenCalledWith(2, -1);
    m.moveMethod.mockResolvedValue(FAIL('옮길 수 없습니다'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '신용 아래로' }));
    });
    expect(m.moveMethod).toHaveBeenCalledWith(1, 1);
    expect(await screen.findByText('옮길 수 없습니다')).toBeInTheDocument();
  });
});

describe('category sheet', () => {
  it('hides a category with an undo toast', async () => {
    wrap(<SettingsScreen {...walletProps()} />);
    fireEvent.click(screen.getByRole('button', { name: '식비' }));
    const dlg = await screen.findByRole('dialog', { name: '식비' });
    fireEvent.click(within(dlg).getByRole('switch', { name: '입력 화면에서 숨기기' }));
    await act(async () => {
      fireEvent.click(within(dlg).getByRole('button', { name: '저장' }));
    });
    expect(m.saveCategory).toHaveBeenCalledWith({ id: 1, name: '식비', hidden: true });
    expect(await screen.findByText('식비를 숨겼습니다')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(m.saveCategory).toHaveBeenLastCalledWith({ id: 1, name: '식비', hidden: false });
  });

  it('adds a category and shows a server error inside the sheet', async () => {
    wrap(<SettingsScreen {...walletProps()} />);
    fireEvent.click(screen.getByRole('button', { name: '+ 카테고리 추가' }));
    const dlg = await screen.findByRole('dialog', { name: '카테고리 추가' });
    expect(within(dlg).queryByRole('switch')).toBeNull();
    fireEvent.change(within(dlg).getByLabelText('이름'), { target: { value: '여행' } });
    m.saveCategory.mockResolvedValueOnce(FAIL('같은 이름이 이미 있습니다'));
    await act(async () => {
      fireEvent.click(within(dlg).getByRole('button', { name: '저장' }));
    });
    expect(within(dlg).getByRole('alert')).toHaveTextContent('같은 이름이 이미 있습니다');
    await act(async () => {
      fireEvent.click(within(dlg).getByRole('button', { name: '저장' }));
    });
    expect(m.saveCategory).toHaveBeenLastCalledWith({ id: null, name: '여행', hidden: false });
    expect(await screen.findByText('여행을 추가했습니다')).toBeInTheDocument();
  });

  it('renames without a hide toggle for the fallback', async () => {
    wrap(<SettingsScreen {...walletProps()} />);
    fireEvent.click(screen.getByRole('button', { name: /^기타\s*숨길 수 없음$/ }));
    const dlg = await screen.findByRole('dialog', { name: '기타' });
    expect(within(dlg).queryByRole('switch')).toBeNull();
    await act(async () => {
      fireEvent.submit(dlg.querySelector('form')!);
    });
    expect(await screen.findByText('저장했습니다')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '취소' })[0]);
  });
});

describe('undo failures', () => {
  it('toasts when undoing a hide fails', async () => {
    wrap(<SettingsScreen {...walletProps()} />);
    fireEvent.click(screen.getByRole('button', { name: '식비' }));
    const dlg = await screen.findByRole('dialog', { name: '식비' });
    fireEvent.click(within(dlg).getByRole('switch', { name: '입력 화면에서 숨기기' }));
    await act(async () => {
      fireEvent.click(within(dlg).getByRole('button', { name: '저장' }));
    });
    m.saveCategory.mockResolvedValueOnce(FAIL('방금 지워진 카테고리입니다'));
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: '되돌리기' }));
    });
    expect(await screen.findByText('방금 지워진 카테고리입니다')).toBeInTheDocument();
  });

  it('toasts a fallback when undoing a delete throws', async () => {
    wrap(<SettingsScreen {...walletProps()} />);
    fireEvent.click(screen.getByRole('button', { name: '체크' }));
    const dlg = await screen.findByRole('dialog', { name: '체크' });
    await act(async () => {
      fireEvent.click(within(dlg).getByRole('button', { name: '삭제' }));
    });
    m.saveMethod.mockRejectedValueOnce(new Error(''));
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: '되돌리기' }));
    });
    expect(await screen.findByText('되돌리지 못했습니다')).toBeInTheDocument();
  });
});

describe('method sheet', () => {
  it('hides delete for a method in use and names the groups', async () => {
    wrap(<SettingsScreen {...walletProps()} />);
    fireEvent.click(screen.getByRole('button', { name: /^신용\s*생활비 고정 · 현금$/ }));
    const dlg = await screen.findByRole('dialog', { name: '신용' });
    expect(within(dlg).getByText('생활비 고정 · 현금에서 쓰는 중')).toBeInTheDocument();
    expect(within(dlg).queryByRole('button', { name: '삭제' })).toBeNull();
    fireEvent.change(within(dlg).getByLabelText('이름'), { target: { value: '신한' } });
    await act(async () => {
      fireEvent.click(within(dlg).getByRole('button', { name: '저장' }));
    });
    expect(m.saveMethod).toHaveBeenCalledWith({ id: 1, name: '신한' });
  });

  it('deletes with an undo that adds it back, or shows why it cannot', async () => {
    wrap(<SettingsScreen {...walletProps()} />);
    fireEvent.click(screen.getByRole('button', { name: '체크' }));
    let dlg = await screen.findByRole('dialog', { name: '체크' });
    m.deleteMethod.mockResolvedValueOnce(
      FAIL('이 수단을 쓰는 그룹이나 기록이 있어 지울 수 없습니다'),
    );
    await act(async () => {
      fireEvent.click(within(dlg).getByRole('button', { name: '삭제' }));
    });
    expect(within(dlg).getByRole('alert')).toHaveTextContent('지울 수 없습니다');
    await act(async () => {
      fireEvent.click(within(dlg).getByRole('button', { name: '삭제' }));
    });
    expect(await screen.findByText('체크를 지웠습니다')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(m.saveMethod).toHaveBeenCalledWith({ id: null, name: '체크' });

    fireEvent.click(screen.getByRole('button', { name: '+ 지급 수단 추가' }));
    dlg = await screen.findByRole('dialog', { name: '지급 수단 추가' });
    m.saveMethod.mockResolvedValueOnce(FAIL('이름을 넣어주세요'));
    await act(async () => {
      fireEvent.click(within(dlg).getByRole('button', { name: '저장' }));
    });
    expect(within(dlg).getByRole('alert')).toHaveTextContent('이름을 넣어주세요');
  });

  it('shows an empty line without methods', () => {
    wrap(<SettingsScreen categories={[]} methods={[]} />);
    expect(screen.getByText('지급 수단이 없습니다')).toBeInTheDocument();
  });
});

const source = (id: number, over: Partial<SourceRow> = {}): SourceRow => ({
  id,
  owner: id === 1 ? '가람' : '나래',
  provider: id === 1 ? 'google' : 'naver',
  account: id === 1 ? 'a@gmail.com' : 'narae',
  color: '#5b8def',
  synced_at: null,
  synced_year: null,
  sync_error: null,
  connected: 1,
  status: 'ok',
  ...over,
});

describe('schedule settings', () => {
  it('lists sources with provider and account, and links Google', () => {
    wrap(<ScheduleSettingsScreen sources={[source(1), source(2)]} />);
    expect(screen.getByRole('heading', { name: '일정 설정' })).toBeInTheDocument();
    expect(screen.getByText('읽기만 합니다')).toBeInTheDocument();
    expect(screen.getByText(/구글 · a@gmail\.com/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '구글 연결' })).toHaveAttribute(
      'href',
      '/api/calendar/google/start',
    );
    expect(screen.queryByText('끊김 ·')).toBeNull();
  });

  it('shows the empty line without sources', () => {
    wrap(<ScheduleSettingsScreen sources={[]} />);
    expect(screen.getByText('연결한 캘린더가 없습니다')).toBeInTheDocument();
  });

  it('renames on blur, skips unchanged names, and restores on failure', async () => {
    wrap(<ScheduleSettingsScreen sources={[source(1)]} />);
    const input = screen.getByRole('textbox', { name: '가람 이름' });
    fireEvent.blur(input);
    expect(m.renameCalendar).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '  ' } });
    fireEvent.blur(input);
    expect(input).toHaveValue('가람');
    fireEvent.change(input, { target: { value: '가람이' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.blur(input);
    });
    expect(m.renameCalendar).toHaveBeenCalledWith(1, '가람이');
    expect(await screen.findByText('이름을 바꿨습니다')).toBeInTheDocument();
    m.renameCalendar.mockResolvedValueOnce(FAIL('이름이 너무 깁니다'));
    fireEvent.change(input, { target: { value: '다른' } });
    await act(async () => {
      fireEvent.blur(input);
    });
    expect(await screen.findByText('이름이 너무 깁니다')).toBeInTheDocument();
    expect(input).toHaveValue('가람');
  });

  it('follows a name changed elsewhere', () => {
    const { rerender } = wrap(<ScheduleSettingsScreen sources={[source(1)]} />);
    rerender(
      <ToastProvider>
        <ScheduleSettingsScreen sources={[source(1, { owner: '새이름' })]} />
      </ToastProvider>,
    );
    expect(screen.getByRole('textbox', { name: '새이름 이름' })).toHaveValue('새이름');
  });

  it('disconnects only on the second tap', async () => {
    wrap(<ScheduleSettingsScreen sources={[source(1)]} />);
    fireEvent.click(screen.getByRole('button', { name: '해제' }));
    expect(m.disconnectCalendar).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '정말 해제' }));
    });
    expect(m.disconnectCalendar).toHaveBeenCalledWith(1);
    expect(await screen.findByText('가람 연결을 해제했습니다')).toBeInTheDocument();
    m.disconnectCalendar.mockResolvedValueOnce(FAIL('이미 해제했습니다'));
    fireEvent.click(screen.getByRole('button', { name: '해제' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '정말 해제' }));
    });
    expect(await screen.findByText('이미 해제했습니다')).toBeInTheDocument();
  });

  it('marks cut sources and reconnects them by provider', () => {
    wrap(
      <ScheduleSettingsScreen
        sources={[
          source(1, { status: 'disconnected', connected: 0 }),
          source(2, { status: 'disconnected', connected: 0 }),
        ]}
      />,
    );
    expect(screen.getAllByText('끊김 ·')).toHaveLength(2);
    const [google, naver] = screen.getAllByText('다시 연결');
    expect(google).toHaveAttribute('href', '/api/calendar/google/start');
    fireEvent.click(naver);
    expect(screen.getByLabelText('네이버 아이디')).toHaveValue('narae');
    expect(screen.getByLabelText('화면에 뜰 이름')).toHaveValue('나래');
  });

  it('connects Naver after the server tries the credentials', async () => {
    wrap(<ScheduleSettingsScreen sources={[]} />);
    fireEvent.click(screen.getByRole('button', { name: '네이버 연결' }));
    const form = screen.getByRole('form', { name: '네이버 연결' });
    const id = within(form).getByLabelText('네이버 아이디');
    expect(id).toHaveAttribute('autocapitalize', 'none');
    expect(id).toHaveAttribute('autocomplete', 'off');
    const go = within(form).getByRole('button', { name: '연결' });
    expect(go).toBeDisabled();
    fireEvent.change(id, { target: { value: 'narae' } });
    fireEvent.change(within(form).getByLabelText('애플리케이션 비밀번호'), {
      target: { value: 'pw' },
    });
    fireEvent.change(within(form).getByLabelText('화면에 뜰 이름'), { target: { value: '나래' } });
    m.connectNaver.mockResolvedValueOnce(FAIL('아이디나 앱 비밀번호가 틀렸습니다'));
    await act(async () => {
      fireEvent.click(go);
    });
    expect(within(form).getByRole('alert')).toHaveTextContent('틀렸습니다');
    await act(async () => {
      fireEvent.click(go);
    });
    expect(m.connectNaver).toHaveBeenLastCalledWith('narae', 'pw', '나래');
    expect(await screen.findByText('네이버 캘린더를 연결했습니다')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: '네이버 연결' })).toBeNull();
  });

  it('cancels the Naver form', () => {
    wrap(<ScheduleSettingsScreen sources={[]} />);
    fireEvent.click(screen.getByRole('button', { name: '네이버 연결' }));
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.getByRole('button', { name: '네이버 연결' })).toBeInTheDocument();
  });

  it('announces the Google result once and clears it from the address', async () => {
    wrap(<ScheduleSettingsScreen sources={[]} google="denied" />);
    expect(await screen.findByText('구글에서 허용하지 않았습니다')).toBeInTheDocument();
    await waitFor(() => expect(m.replace).toHaveBeenCalledWith('/schedule/settings'));
    expect(m.replace).toHaveBeenCalledTimes(1);
  });
});
