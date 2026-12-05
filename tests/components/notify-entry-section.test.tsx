import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * 서비스 설정의 알림 섹션이 종류 표(lib/notify/kinds.ts) 그대로 가계부의 `생활비 기록`을 그리는가.
 * 사건형이라 토글만 있고 시각·요일 칩이 없다. 브라우저 쪽(push-client)은 흉내 낸다.
 */

const m = vi.hoisted(() => ({
  saveNotifyPref: vi.fn(),
  deviceState: vi.fn(),
}));
vi.mock('@/lib/actions', () => ({ saveNotifyPref: m.saveNotifyPref, sendTestPush: vi.fn() }));
vi.mock('@/components/platform/push-client', () => ({
  deviceState: m.deviceState,
  askPermission: vi.fn(),
  subscribeDevice: vi.fn(),
  deviceEndpoint: vi.fn(),
  unsubscribeDevice: vi.fn(),
}));

import { NotifySection } from '@/components/platform/NotifySection';
import { ToastProvider } from '@/components/ui/Toast';
import { NOTIFY_KINDS } from '@/lib/notify/kinds';
import type { NotifyPrefState, NotifyState } from '@/lib/notify/state';

/** 행이 없는 사람의 상태 - 종류 표의 기본값 그대로(lib/notify/prefs.ts와 같은 모양) */
const defaults = (): NotifyPrefState[] =>
  NOTIFY_KINDS.map((k) => ({
    key: k.key,
    area: k.area,
    label: k.label,
    type: k.type,
    enabled: k.defaultOn,
    atMin: k.type === 'daily' ? k.defaultAt : null,
    days: k.type === 'daily' ? k.defaultDays : null,
  }));

const view = (prefs = defaults()) => {
  const notify: NotifyState = { canSend: true, publicKey: 'BKey', devices: 1, prefs };
  return render(
    <ToastProvider>
      <NotifySection notify={notify} />
    </ToastProvider>,
  );
};

beforeEach(() => {
  m.saveNotifyPref.mockReset();
  m.saveNotifyPref.mockResolvedValue({ ok: true, data: undefined });
  m.deviceState.mockResolvedValue('on');
});

describe('wallet entry notice in the settings', () => {
  it('draws 가계부 · 생활비 기록 as a toggle that starts off, with no time or day chips', async () => {
    const { container } = view();
    await screen.findByText('이 기기 · 받는 중');
    const sw = screen.getByRole('switch', { name: '가계부 생활비 기록' });
    expect(sw).not.toBeChecked();
    expect(sw).not.toBeDisabled();
    const heads = [...container.querySelectorAll('.ntf-area-head')].map((h) => h.textContent);
    expect(heads).toContain('가계부');
    const row = sw.closest('.ntf-kind') as HTMLElement;
    expect(within(row).queryAllByRole('radio', { hidden: true })).toEqual([]);
    expect(row.querySelector('.ntf-more')).toBeNull();
  });

  it('saves the toggle for wallet.entry and says it is on without a time', async () => {
    view();
    await screen.findByText('이 기기 · 받는 중');
    fireEvent.click(screen.getByRole('switch', { name: '가계부 생활비 기록' }));
    await waitFor(() =>
      expect(m.saveNotifyPref).toHaveBeenCalledWith('wallet.entry', expect.objectContaining({ enabled: true })),
    );
    expect(await screen.findByText('가계부 알림을 켰습니다')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: '가계부 생활비 기록' }));
    await waitFor(() =>
      expect(m.saveNotifyPref).toHaveBeenLastCalledWith('wallet.entry', expect.objectContaining({ enabled: false })),
    );
  });
});

describe('schedule new-event notice in the settings', () => {
  it('draws 일정 · 새 일정 as a toggle only, in table order after 가계부, and saves schedule.new', async () => {
    const { container } = view();
    await screen.findByText('이 기기 · 받는 중');
    const sw = screen.getByRole('switch', { name: '일정 새 일정' });
    expect(sw).not.toBeChecked();
    const row = sw.closest('.ntf-kind') as HTMLElement;
    expect(row.querySelector('.ntf-more')).toBeNull();
    const heads = [...container.querySelectorAll('.ntf-area-head')].map((h) => h.textContent);
    expect(heads.indexOf('일정')).toBeGreaterThan(heads.indexOf('가계부'));

    fireEvent.click(sw);
    await waitFor(() =>
      expect(m.saveNotifyPref).toHaveBeenCalledWith('schedule.new', expect.objectContaining({ enabled: true })),
    );
    expect(await screen.findByText('일정 알림을 켰습니다')).toBeInTheDocument();
  });
});
