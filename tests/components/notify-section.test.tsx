import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * 서비스 설정의 알림 섹션(components/platform/NotifySection.tsx) 중 notify.test.tsx가 안 보는 것:
 * 이 기기 상태 일곱 가지, 켜는 길의 갈래, 즉시 저장 줄 세우기, 직접 시각, 테스트 알림의 오류.
 * 브라우저 쪽(push-client)은 흉내 낸다 - 그쪽은 push-client.test.tsx가 본다.
 */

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
import type { NotifyPrefState, NotifyState } from '@/lib/notify/state';

const digest = (over: Partial<NotifyPrefState> = {}): NotifyPrefState => ({
  key: 'reading.digest',
  area: 'reading',
  label: '새 글 알림',
  type: 'daily',
  enabled: false,
  atMin: 480,
  days: 62,
  ...over,
});

const state = (prefs: NotifyPrefState[] = [digest()], over: Partial<NotifyState> = {}): NotifyState => ({
  canSend: true,
  publicKey: 'BKey',
  devices: 0,
  prefs,
  ...over,
});

const view = (s = state()) =>
  render(
    <ToastProvider>
      <NotifySection notify={s} />
    </ToastProvider>,
  );

const toggle = (name = '읽을거리 새 글 알림') => screen.getByRole('switch', { name });
const radio = (name: string | RegExp, hidden = false) => screen.getByRole('radio', { name, hidden });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.saveNotifyPref.mockResolvedValue({ ok: true, data: undefined });
  m.sendTestPush.mockResolvedValue({ ok: true, data: { sent: 1 } });
  m.subscribeDevice.mockResolvedValue(undefined);
  m.deviceEndpoint.mockResolvedValue('https://fcm.googleapis.com/fcm/send/x');
  m.unsubscribeDevice.mockResolvedValue(undefined);
  m.askPermission.mockResolvedValue('granted');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('device state line', () => {
  it.each([
    ['ios', 'iPhone은 홈 화면에 추가해야 받습니다', '공유 › 홈 화면에 추가'],
    ['unsupported', '이 브라우저는 알림을 지원하지 않습니다', null],
    ['denied', '이 기기 · 권한 거부됨', '기기 설정 › home › 알림에서 켜세요'],
    ['on', '이 기기 · 받는 중', null],
    ['lost', '이 기기 · 연결이 끊겼습니다', null],
    ['default', '이 기기 · 아직 받지 않음', null],
  ])('shows the %s state with its hint', async (s, text, sub) => {
    m.deviceState.mockResolvedValue(s);
    const { container } = view();
    const line = container.querySelector('.ntf-device') as HTMLElement;
    await waitFor(() => expect(line).toHaveTextContent(text));
    if (sub) expect(screen.getByText(sub)).toBeInTheDocument();
  });

  it.each(['ios', 'unsupported', 'denied'])('cannot turn an off toggle on in the blocked %s state', async (s) => {
    m.deviceState.mockResolvedValue(s);
    view();
    await waitFor(() => expect(m.deviceState).toHaveBeenCalled());
    await screen.findByText(/이 (기기|브라우저)|iPhone/);
    expect(toggle()).toBeDisabled();
  });

  it.each(['on', 'lost', 'default'])('can turn the toggle on in the %s state', async (s) => {
    m.deviceState.mockResolvedValue(s);
    view();
    await waitFor(() => expect(toggle()).not.toBeDisabled());
  });

  it('keeps the toggle disabled while the device state is still unknown', () => {
    m.deviceState.mockReturnValue(new Promise(() => {}));
    view();
    expect(toggle()).toBeDisabled();
  });

  it('falls back to unsupported when reading the device state throws', async () => {
    m.deviceState.mockRejectedValue(new Error('no sw'));
    view();
    expect(await screen.findByText('이 브라우저는 알림을 지원하지 않습니다')).toBeInTheDocument();
  });

  it('asks the device state with the public key', async () => {
    m.deviceState.mockResolvedValue('on');
    view();
    await waitFor(() => expect(m.deviceState).toHaveBeenCalledWith('BKey'));
  });

  it('checks again when the page becomes visible (back from device settings)', async () => {
    m.deviceState.mockResolvedValue('denied');
    view();
    await screen.findByText('이 기기 · 권한 거부됨');
    m.deviceState.mockResolvedValue('default');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await screen.findByText('이 기기 · 아직 받지 않음')).toBeInTheDocument();
    expect(m.deviceState).toHaveBeenCalledTimes(2);
  });

  it('shows the test button only while this device is receiving', async () => {
    m.deviceState.mockResolvedValue('lost');
    view();
    await screen.findByText('이 기기 · 연결이 끊겼습니다');
    expect(screen.queryByRole('button', { name: '테스트 알림 보내기' })).toBeNull();
  });
});

describe('turning a kind on and off', () => {
  it('does not ask permission again when it is already granted but the device was lost', async () => {
    m.deviceState.mockResolvedValue('lost');
    view();
    await screen.findByText('이 기기 · 연결이 끊겼습니다');
    fireEvent.click(toggle());
    await waitFor(() => expect(m.saveNotifyPref).toHaveBeenCalled());
    expect(m.askPermission).not.toHaveBeenCalled();
    expect(m.subscribeDevice).toHaveBeenCalledWith('BKey');
    expect(await screen.findByText('이 기기 · 받는 중')).toBeInTheDocument();
  });

  it('only saves the pref when this device is already receiving', async () => {
    m.deviceState.mockResolvedValue('on');
    view();
    await screen.findByText('이 기기 · 받는 중');
    fireEvent.click(toggle());
    await waitFor(() =>
      expect(m.saveNotifyPref).toHaveBeenCalledWith('reading.digest', { enabled: true, atMin: 480, days: 62 }),
    );
    expect(m.askPermission).not.toHaveBeenCalled();
    expect(m.subscribeDevice).not.toHaveBeenCalled();
  });

  it('stays in the default state when the permission prompt is dismissed', async () => {
    m.deviceState.mockResolvedValue('default');
    m.askPermission.mockResolvedValue('default');
    view();
    await screen.findByText('이 기기 · 아직 받지 않음');
    fireEvent.click(toggle());
    expect(await screen.findByText('알림을 켜지 못했습니다')).toBeInTheDocument();
    expect(toggle()).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('이 기기 · 아직 받지 않음')).toBeInTheDocument();
  });

  it('turns back off and re-checks the device when subscribing fails', async () => {
    m.deviceState.mockResolvedValue('default');
    m.subscribeDevice.mockRejectedValue(new Error('AbortError'));
    view();
    await screen.findByText('이 기기 · 아직 받지 않음');
    fireEvent.click(toggle());
    expect(await screen.findByText('알림을 켜지 못했습니다')).toBeInTheDocument();
    expect(toggle()).toHaveAttribute('aria-checked', 'false');
    expect(m.saveNotifyPref).not.toHaveBeenCalled();
    expect(m.deviceState).toHaveBeenCalledTimes(2);
  });

  it('turns back off when the server refuses to save the pref after subscribing', async () => {
    m.deviceState.mockResolvedValue('on');
    m.saveNotifyPref.mockResolvedValue({ ok: false, error: '저장 실패' });
    view();
    await screen.findByText('이 기기 · 받는 중');
    fireEvent.click(toggle());
    expect(await screen.findByText('알림을 켜지 못했습니다')).toBeInTheDocument();
    await waitFor(() => expect(toggle()).toHaveAttribute('aria-checked', 'false'));
  });

  it('turns off by saving enabled false, without touching the device', async () => {
    m.deviceState.mockResolvedValue('on');
    view(state([digest({ enabled: true })]));
    await screen.findByText('이 기기 · 받는 중');
    fireEvent.click(toggle());
    await waitFor(() =>
      expect(m.saveNotifyPref).toHaveBeenCalledWith('reading.digest', { enabled: false, atMin: 480, days: 62 }),
    );
    expect(m.askPermission).not.toHaveBeenCalled();
    expect(m.subscribeDevice).not.toHaveBeenCalled();
    expect(m.unsubscribeDevice).not.toHaveBeenCalled();
  });

  it('draws an event kind as a toggle only and confirms without a time', async () => {
    m.deviceState.mockResolvedValue('on');
    view(state([{ key: 'todo.assigned', area: 'todo', label: '맡긴 일', type: 'event', enabled: false, atMin: null, days: null }]));
    await screen.findByText('이 기기 · 받는 중');
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(toggle('할 일 맡긴 일'));
    expect(await screen.findByText('할 일 알림을 켰습니다')).toBeInTheDocument();
  });

  it('groups kinds under their area heading in table order', async () => {
    m.deviceState.mockResolvedValue('on');
    const { container } = view(
      state([
        digest(),
        { key: 'todo.assigned', area: 'todo', label: '맡긴 일', type: 'event', enabled: false, atMin: null, days: null },
      ]),
    );
    await screen.findByText('이 기기 · 받는 중');
    const heads = [...container.querySelectorAll('.ntf-area-head')].map((h) => h.textContent);
    expect(heads).toEqual(['읽을거리', '할 일']);
  });
});

describe('queued instant save', () => {
  it('sends only the newest state for taps made while a save is in flight', async () => {
    m.deviceState.mockResolvedValue('on');
    const first = deferred<{ ok: true; data: undefined }>();
    m.saveNotifyPref.mockReturnValueOnce(first.promise);
    view(state([digest({ enabled: true })]));
    await screen.findByText('이 기기 · 받는 중');

    fireEvent.click(radio('점심 12:30'));
    await waitFor(() => expect(m.saveNotifyPref).toHaveBeenCalledTimes(1));
    fireEvent.click(radio('퇴근길 18:30'));
    fireEvent.click(radio('자기 전 22:00'));
    expect(radio('자기 전 22:00')).toHaveAttribute('aria-checked', 'true');

    await act(async () => first.resolve({ ok: true, data: undefined }));
    await waitFor(() => expect(m.saveNotifyPref).toHaveBeenCalledTimes(2));
    expect(m.saveNotifyPref.mock.calls.map((c) => c[1].atMin)).toEqual([750, 1320]);
  });

  it('reverts to the last state the server accepted, not the previous tap', async () => {
    m.deviceState.mockResolvedValue('on');
    const first = deferred<{ ok: true; data: undefined }>();
    m.saveNotifyPref.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ ok: false, error: 'x' });
    view(state([digest({ enabled: true })]));
    await screen.findByText('이 기기 · 받는 중');

    fireEvent.click(radio('점심 12:30'));
    await waitFor(() => expect(m.saveNotifyPref).toHaveBeenCalledTimes(1));
    fireEvent.click(radio('퇴근길 18:30'));
    fireEvent.click(radio('자기 전 22:00'));
    await act(async () => first.resolve({ ok: true, data: undefined }));

    expect(await screen.findByText('저장하지 못했습니다')).toBeInTheDocument();
    expect(radio('점심 12:30')).toHaveAttribute('aria-checked', 'true');
    expect(radio('퇴근길 18:30')).toHaveAttribute('aria-checked', 'false');
  });

  it('carries a time change and a day change made back to back into one saved state', async () => {
    m.deviceState.mockResolvedValue('on');
    view(state([digest({ enabled: true })]));
    await screen.findByText('이 기기 · 받는 중');
    fireEvent.click(radio('퇴근길 18:30'));
    fireEvent.click(radio('매일'));
    await waitFor(() =>
      expect(m.saveNotifyPref).toHaveBeenLastCalledWith('reading.digest', { enabled: true, atMin: 1110, days: 127 }),
    );
    expect(m.saveNotifyPref).toHaveBeenCalledTimes(1);
  });
});

describe('time and days', () => {
  it('shows no time input while a preset time is picked', async () => {
    m.deviceState.mockResolvedValue('on');
    view(state([digest({ enabled: true })]));
    await screen.findByText('이 기기 · 받는 중');
    expect(screen.queryByLabelText('새 글 알림 시각 직접 입력')).toBeNull();
  });

  it('opens a focused time input filled with the current time when 직접 is tapped, and saves a typed time', async () => {
    m.deviceState.mockResolvedValue('on');
    view(state([digest({ enabled: true })]));
    await screen.findByText('이 기기 · 받는 중');
    fireEvent.click(radio('직접'));
    const input = screen.getByLabelText('새 글 알림 시각 직접 입력') as HTMLInputElement;
    expect(input).toHaveFocus();
    expect(input.value).toBe('08:00');
    expect(radio(/^직접\s*08:00$/)).toHaveAttribute('aria-checked', 'true');
    expect(radio('출근길 08:00')).toHaveAttribute('aria-checked', 'false');
    expect(m.saveNotifyPref).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '07:15' } });
    await waitFor(() =>
      expect(m.saveNotifyPref).toHaveBeenCalledWith('reading.digest', { enabled: true, atMin: 435, days: 62 }),
    );
    expect(radio(/^직접\s*07:15$/)).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('07:15', { selector: '.ntf-when .num' })).toBeInTheDocument();
  });

  it('shows a saved custom time in the input on load without taking focus', async () => {
    m.deviceState.mockResolvedValue('on');
    view(state([digest({ enabled: true, atMin: 435 })]));
    await screen.findByText('이 기기 · 받는 중');
    const input = screen.getByLabelText('새 글 알림 시각 직접 입력') as HTMLInputElement;
    expect(input.value).toBe('07:15');
    expect(input).not.toHaveFocus();
  });

  it('hides the time input again when a preset chip is picked', async () => {
    m.deviceState.mockResolvedValue('on');
    view(state([digest({ enabled: true })]));
    await screen.findByText('이 기기 · 받는 중');
    fireEvent.click(radio('직접'));
    fireEvent.click(radio('점심 12:30'));
    expect(screen.queryByLabelText('새 글 알림 시각 직접 입력')).toBeNull();
    expect(radio('점심 12:30')).toHaveAttribute('aria-checked', 'true');
  });

  it('ignores a cleared time input', async () => {
    m.deviceState.mockResolvedValue('on');
    view(state([digest({ enabled: true })]));
    await screen.findByText('이 기기 · 받는 중');
    fireEvent.click(radio('직접'));
    fireEvent.change(screen.getByLabelText('새 글 알림 시각 직접 입력'), { target: { value: '' } });
    expect(m.saveNotifyPref).not.toHaveBeenCalled();
  });

  it('shows a custom-day pref as picked days with neither day chip checked', async () => {
    m.deviceState.mockResolvedValue('on');
    view(state([digest({ enabled: true, days: 1 })]));
    await screen.findByText('이 기기 · 받는 중');
    expect(screen.getByText('정한 요일', { exact: false })).toBeInTheDocument();
    expect(radio('매일')).toHaveAttribute('aria-checked', 'false');
    expect(radio('평일')).toHaveAttribute('aria-checked', 'false');
  });

  it('reads a missing time and days as midnight every day', async () => {
    m.deviceState.mockResolvedValue('on');
    view(state([digest({ enabled: true, atMin: null, days: null })]));
    await screen.findByText('이 기기 · 받는 중');
    expect(radio('매일')).toHaveAttribute('aria-checked', 'true');
    expect(radio(/^직접\s*00:00$/)).toHaveAttribute('aria-checked', 'true');
  });

  it('keeps the chips out of the tab order while the kind is off', async () => {
    m.deviceState.mockResolvedValue('on');
    view();
    await screen.findByText('이 기기 · 받는 중');
    expect(radio('점심 12:30', true)).toHaveAttribute('tabindex', '-1');
    expect(radio('매일', true)).toHaveAttribute('tabindex', '-1');
  });
});

describe('test notification', () => {
  it('marks the device lost without unsubscribing when the server has no device for it', async () => {
    m.deviceState.mockResolvedValue('on');
    m.sendTestPush.mockResolvedValue({ ok: false, error: '알림을 받을 기기가 없습니다' });
    view();
    fireEvent.click(await screen.findByRole('button', { name: '테스트 알림 보내기' }));
    expect(await screen.findByText('이 기기 · 연결이 끊겼습니다')).toBeInTheDocument();
    expect(m.unsubscribeDevice).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '다시 연결' })).toBeInTheDocument();
  });

  it('shows a generic retry message for other errors and re-checks the device', async () => {
    m.deviceState.mockResolvedValue('on');
    m.sendTestPush.mockResolvedValue({ ok: false, error: '503 upstream down' });
    view();
    fireEvent.click(await screen.findByRole('button', { name: '테스트 알림 보내기' }));
    expect(await screen.findByText('보내지 못했습니다. 잠시 뒤 다시 눌러 주세요')).toBeInTheDocument();
    expect(m.deviceState).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('503 upstream down')).toBeNull();
  });

  it('still marks the device lost when unsubscribing the dead subscription fails', async () => {
    m.deviceState.mockResolvedValue('on');
    m.sendTestPush.mockResolvedValue({ ok: false, error: '구독이 만료됐습니다. 알림을 다시 켜 주세요' });
    m.unsubscribeDevice.mockRejectedValue(new Error('already gone'));
    view();
    fireEvent.click(await screen.findByRole('button', { name: '테스트 알림 보내기' }));
    expect(await screen.findByText('이 기기 · 연결이 끊겼습니다')).toBeInTheDocument();
  });

  it('locks the button for 5 seconds against double taps', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    m.deviceState.mockResolvedValue('on');
    view();
    fireEvent.click(await screen.findByRole('button', { name: '테스트 알림 보내기' }));
    expect(await screen.findByText('테스트 알림을 보냈습니다')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '보내는 중' })).toBeDisabled();
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByRole('button', { name: '테스트 알림 보내기' })).not.toBeDisabled();
    expect(m.sendTestPush).toHaveBeenCalledTimes(1);
  });
});

describe('reconnect', () => {
  it('says it could not reconnect and re-checks when subscribing fails', async () => {
    m.deviceState.mockResolvedValue('lost');
    m.subscribeDevice.mockRejectedValue(new Error('no'));
    view();
    fireEvent.click(await screen.findByRole('button', { name: '다시 연결' }));
    expect(await screen.findByText('알림을 켜지 못했습니다')).toBeInTheDocument();
    expect(m.deviceState).toHaveBeenCalledTimes(2);
  });
});
