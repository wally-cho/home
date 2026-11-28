import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const m = vi.hoisted(() => ({
  saveNotifyPref: vi.fn(),
  sendTestPush: vi.fn(),
  deviceState: vi.fn(),
  askPermission: vi.fn(),
  subscribeDevice: vi.fn(),
  deviceEndpoint: vi.fn(),
  unsubscribeDevice: vi.fn(),
}));
vi.mock('@/lib/actions', () => ({
  saveNotifyPref: m.saveNotifyPref,
  sendTestPush: m.sendTestPush,
}));
vi.mock('@/components/platform/push-client', () => ({
  deviceState: m.deviceState,
  askPermission: m.askPermission,
  subscribeDevice: m.subscribeDevice,
  deviceEndpoint: m.deviceEndpoint,
  unsubscribeDevice: m.unsubscribeDevice,
}));

import { NotifySection } from '@/components/platform/NotifySection';
import { ToastProvider } from '@/components/ui/Toast';
import type { NotifyState } from '@/lib/notify/state';

const state = (over: Partial<NotifyState> = {}): NotifyState => ({
  canSend: true,
  publicKey: 'BKey',
  devices: 0,
  prefs: [
    {
      key: 'reading.digest',
      area: 'reading',
      label: '기사 볼 시간',
      type: 'daily',
      enabled: false,
      atMin: 480,
      days: 62,
    },
  ],
  ...over,
});
const view = (s = state()) =>
  render(
    <ToastProvider>
      <NotifySection notify={s} />
    </ToastProvider>,
  );
const toggle = () => screen.getByRole('switch', { name: '읽을거리 기사 볼 시간' });

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.saveNotifyPref.mockResolvedValue({ ok: true, data: undefined });
  m.sendTestPush.mockResolvedValue({ ok: true, data: { sent: 1 } });
  m.subscribeDevice.mockResolvedValue(undefined);
  m.deviceEndpoint.mockResolvedValue('https://fcm.googleapis.com/fcm/send/x');
  m.unsubscribeDevice.mockResolvedValue(undefined);
});

describe('NotifySection', () => {
  it('says the server cannot send when there is no key, but still shows the rows, locked', () => {
    view(state({ canSend: false, publicKey: null }));
    expect(screen.getByRole('heading', { name: '알림' })).toBeInTheDocument();
    expect(screen.getByText('이 서버에서는 알림을 보낼 수 없습니다')).toBeInTheDocument();
    // 이런 설정이 있다는 것은 보인다. 켜지만 못 한다
    expect(toggle()).toBeDisabled();
    expect(m.deviceState).not.toHaveBeenCalled();
  });

  it('keeps the section with one line when the notify state could not be read', () => {
    render(
      <ToastProvider>
        <NotifySection notify={null} />
      </ToastProvider>,
    );
    expect(screen.getByRole('heading', { name: '알림' })).toBeInTheDocument();
    expect(screen.getByText('불러오지 못했습니다')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('opens a visible time input for 직접, filled with the current time, and saves what is typed', async () => {
    m.deviceState.mockResolvedValue('on');
    const s = state();
    s.prefs[0] = { ...s.prefs[0], enabled: true };
    view(s);
    await screen.findByText('이 기기 · 받는 중');
    expect(screen.queryByLabelText('기사 볼 시간 시각 직접 입력')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: '직접' }));
    const input = screen.getByLabelText('기사 볼 시간 시각 직접 입력');
    expect(input).toHaveValue('08:00');
    expect(input).toHaveFocus();
    expect(screen.getByRole('radio', { name: /직접/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: '출근길 08:00' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    fireEvent.change(input, { target: { value: '07:30' } });
    await waitFor(() =>
      expect(m.saveNotifyPref).toHaveBeenCalledWith('reading.digest', {
        enabled: true,
        atMin: 450,
        days: 62,
      }),
    );
    expect(screen.getByRole('radio', { name: '직접' })).toHaveAttribute('aria-checked', 'true');
    expect(input).toHaveValue('07:30');
    // 프리셋을 고르면 입력칸이 접힌다
    fireEvent.click(screen.getByRole('radio', { name: '퇴근길 18:30' }));
    expect(screen.queryByLabelText('기사 볼 시간 시각 직접 입력')).toBeNull();
  });

  it('opens with the input shown when the saved time is not a preset', async () => {
    m.deviceState.mockResolvedValue('on');
    const s = state();
    s.prefs[0] = { ...s.prefs[0], enabled: true, atMin: 455 };
    view(s);
    await screen.findByText('이 기기 · 받는 중');
    const input = screen.getByLabelText('기사 볼 시간 시각 직접 입력');
    expect(input).toHaveValue('07:35');
    expect(input).not.toHaveFocus();
  });

  it('blocks turning on when permission is denied, but keeps an enabled toggle switchable off', async () => {
    m.deviceState.mockResolvedValue('denied');
    const s = state();
    view(s);
    expect(await screen.findByText('이 기기 · 권한 거부됨')).toBeInTheDocument();
    expect(toggle()).toBeDisabled();

    m.deviceState.mockResolvedValue('denied');
    const on = state();
    on.prefs[0] = { ...on.prefs[0], enabled: true };
    const r = view(on);
    await waitFor(() => expect(r.container.querySelector('[role="switch"]')).not.toBeDisabled());
  });

  it('asks permission in the tap, subscribes, saves the pref and confirms with the time', async () => {
    m.deviceState.mockResolvedValue('default');
    m.askPermission.mockResolvedValue('granted');
    view();
    await screen.findByText('이 기기 · 아직 받지 않음');
    fireEvent.click(toggle());
    // 권한은 같은 핸들러에서 바로 묻는다(첫 await 전)
    expect(m.askPermission).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(m.saveNotifyPref).toHaveBeenCalledWith('reading.digest', {
        enabled: true,
        atMin: 480,
        days: 62,
      }),
    );
    expect(m.subscribeDevice).toHaveBeenCalledWith('BKey');
    expect(await screen.findByText('읽을거리 알림을 켰습니다 · 평일 08:00')).toBeInTheDocument();
    expect(screen.getByText('이 기기 · 받는 중')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '테스트 알림 보내기' })).toBeInTheDocument();
  });

  it('turns the toggle back off when permission is refused', async () => {
    m.deviceState.mockResolvedValue('default');
    m.askPermission.mockResolvedValue('denied');
    view();
    await screen.findByText('이 기기 · 아직 받지 않음');
    fireEvent.click(toggle());
    expect(await screen.findByText('알림을 켜지 못했습니다')).toBeInTheDocument();
    expect(toggle()).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('이 기기 · 권한 거부됨')).toBeInTheDocument();
    expect(m.saveNotifyPref).not.toHaveBeenCalled();
  });

  it('saves a picked time chip and rolls back to the last saved state on failure', async () => {
    m.deviceState.mockResolvedValue('on');
    const s = state();
    s.prefs[0] = { ...s.prefs[0], enabled: true };
    view(s);
    await screen.findByText('이 기기 · 받는 중');
    fireEvent.click(screen.getByRole('radio', { name: '점심 12:30' }));
    await waitFor(() =>
      expect(m.saveNotifyPref).toHaveBeenCalledWith('reading.digest', {
        enabled: true,
        atMin: 750,
        days: 62,
      }),
    );
    expect(screen.getByRole('radio', { name: '점심 12:30' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    m.saveNotifyPref.mockResolvedValue({ ok: false, error: 'x' });
    fireEvent.click(screen.getByRole('radio', { name: '매일' }));
    expect(await screen.findByText('저장하지 못했습니다')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '평일' })).toHaveAttribute('aria-checked', 'true');
  });

  it('offers reconnect when permission is granted but this device has no subscription', async () => {
    m.deviceState.mockResolvedValue('lost');
    view();
    fireEvent.click(await screen.findByRole('button', { name: '다시 연결' }));
    expect(await screen.findByText('이 기기를 다시 연결했습니다')).toBeInTheDocument();
    expect(m.subscribeDevice).toHaveBeenCalledWith('BKey');
  });

  it('sends the test only to this device, and shows reconnect when the push server says it is gone', async () => {
    m.deviceState.mockResolvedValue('on');
    view();
    fireEvent.click(await screen.findByRole('button', { name: '테스트 알림 보내기' }));
    expect(await screen.findByText('테스트 알림을 보냈습니다')).toBeInTheDocument();
    expect(m.sendTestPush).toHaveBeenCalledWith('https://fcm.googleapis.com/fcm/send/x');
    expect(screen.getByRole('button', { name: '보내는 중' })).toBeDisabled();

    m.sendTestPush.mockResolvedValue({
      ok: false,
      error: '구독이 만료됐습니다. 알림을 다시 켜 주세요',
    });
    const r = view();
    fireEvent.click(
      (await r.findAllByRole('button', { name: '테스트 알림 보내기' })).at(-1) as HTMLElement,
    );
    expect(await r.findByText('구독이 만료됐습니다. 알림을 다시 켜 주세요')).toBeInTheDocument();
    expect(m.unsubscribeDevice).toHaveBeenCalled();
    expect(r.getByText('이 기기 · 연결이 끊겼습니다')).toBeInTheDocument();
  });

  it('does not send at all when this device has no subscription - that would ring every device', async () => {
    m.deviceState.mockResolvedValue('on');
    m.deviceEndpoint.mockResolvedValue(undefined);
    view();
    fireEvent.click(await screen.findByRole('button', { name: '테스트 알림 보내기' }));
    expect(await screen.findByText('이 기기의 연결이 끊겼습니다')).toBeInTheDocument();
    expect(m.sendTestPush).not.toHaveBeenCalled();
    expect(screen.getByText('이 기기 · 연결이 끊겼습니다')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다시 연결' })).toBeInTheDocument();
  });
});
