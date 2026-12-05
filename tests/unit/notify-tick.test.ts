import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 1분 틱의 흐름(lib/notify/tick.ts)을 DB 없이 본다. 실제 발송·기록 경로는 tests/db/notify.test.ts가
 * 진짜 MySQL로 본다. 여기서는 겹침 막기, 던지지 않기, 사람 하나의 실패가 다른 사람을 막지 않기,
 * 하루 한 번 정리, 타이머 정렬처럼 DB와 상관없는 규칙만 본다.
 */

const m = vi.hoisted(() => ({
  closeStale: vi.fn(),
  hasKey: vi.fn(),
  claim: vi.fn(),
  deliver: vi.fn(),
  recordSkipped: vi.fn(),
  dispatchPending: vi.fn(),
  pruneNotifications: vi.fn(),
  vapid: vi.fn(),
  deviceCount: vi.fn(),
  prefsForKind: vi.fn(),
  allowedIds: vi.fn(),
  prepare: vi.fn(),
  build: vi.fn(),
  syncCalendarsOnTick: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ db: { tag: 'pool' } }));
vi.mock('@/lib/members', () => ({ allowedIds: m.allowedIds }));
vi.mock('@/lib/calendar', () => ({ syncCalendarsOnTick: m.syncCalendarsOnTick }));
vi.mock('@/lib/notify/outbox', () => ({
  closeStale: m.closeStale,
  hasKey: m.hasKey,
  claim: m.claim,
  deliver: m.deliver,
  recordSkipped: m.recordSkipped,
  dispatchPending: m.dispatchPending,
  pruneNotifications: m.pruneNotifications,
}));
vi.mock('@/lib/notify/push', () => ({ vapid: m.vapid, deviceCount: m.deviceCount }));
vi.mock('@/lib/notify/prefs', () => ({ prefsForKind: m.prefsForKind }));
vi.mock('@/lib/notify/builders', () => ({
  BUILDERS: { 'reading.digest': { prepare: m.prepare, build: m.build } },
}));

// 2026-11-27(금) 08:05 KST
const NOW = new Date('2026-11-26T23:05:00Z');
const pref = (atMin = 480) => ({
  key: 'reading.digest',
  area: 'reading',
  label: '새 글 알림',
  type: 'daily' as const,
  enabled: true,
  atMin,
  days: 127,
});

async function load() {
  vi.resetModules();
  return import('@/lib/notify/tick');
}

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.vapid.mockReturnValue({ publicKey: 'p', privateKey: 'k', subject: 'https://home.example.test' });
  m.allowedIds.mockReturnValue(['111', '222']);
  m.prefsForKind.mockResolvedValue([
    { kakaoId: '111', pref: pref() },
    { kakaoId: '222', pref: pref() },
  ]);
  m.hasKey.mockResolvedValue(false);
  m.deviceCount.mockResolvedValue(1);
  m.build.mockResolvedValue({ title: '새 글 2개', body: '토스 테크', url: '/reading' });
  let id = 0;
  m.claim.mockImplementation(async () => ++id);
  m.deliver.mockResolvedValue({ devices: 1, sent: 1, gone: 0, error: null });
  m.dispatchPending.mockResolvedValue(0);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (globalThis.__homeNotifyTimer) clearTimeout(globalThis.__homeNotifyTimer);
  globalThis.__homeNotifyTimer = undefined;
});

describe('runTick', () => {
  it('sends to each due person and returns how many got it', async () => {
    const t = await load();
    expect(await t.runTick(NOW)).toBe(2);
    expect(m.deliver).toHaveBeenCalledTimes(2);
    expect(m.claim.mock.calls[0][0]).toMatchObject({
      kakaoId: '111',
      kind: 'reading.digest',
      dedupeKey: 'reading.digest:111:2026-11-27',
      title: '새 글 2개',
    });
  });

  it('keeps going for the next person when one person’s digest throws', async () => {
    m.build.mockRejectedValueOnce(new Error('피드 파싱 실패'));
    const t = await load();
    expect(await t.runTick(NOW)).toBe(1);
    expect(m.claim).toHaveBeenCalledTimes(1);
    expect(m.claim.mock.calls[0][0]).toMatchObject({ kakaoId: '222' });
    expect(console.error).toHaveBeenCalledWith('[notify] reading.digest 111 실패', expect.any(Error));
  });

  it('keeps going when the pre-send feed refresh throws', async () => {
    m.prepare.mockRejectedValueOnce(new Error('timeout'));
    const t = await load();
    expect(await t.runTick(NOW)).toBe(1);
  });

  it('does not build or send when the day’s key is already taken', async () => {
    m.hasKey.mockResolvedValue(true);
    const t = await load();
    expect(await t.runTick(NOW)).toBe(0);
    expect(m.build).not.toHaveBeenCalled();
    expect(m.deliver).not.toHaveBeenCalled();
  });

  it('does not deliver when another container claimed the key first', async () => {
    m.claim.mockResolvedValue(null);
    const t = await load();
    expect(await t.runTick(NOW)).toBe(0);
    expect(m.deliver).not.toHaveBeenCalled();
  });

  it('records a skip instead of sending when there is nothing new', async () => {
    m.build.mockResolvedValue(null);
    const t = await load();
    expect(await t.runTick(NOW)).toBe(0);
    expect(m.recordSkipped).toHaveBeenCalledTimes(2);
    expect(m.recordSkipped.mock.calls[0][0]).toMatchObject({
      dedupeKey: 'reading.digest:111:2026-11-27',
      url: '/reading',
    });
    expect(m.claim).not.toHaveBeenCalled();
  });

  it('does not count a delivery no device accepted', async () => {
    m.deliver.mockResolvedValue({ devices: 1, sent: 0, gone: 1, error: '구독이 만료됐습니다' });
    const t = await load();
    expect(await t.runTick(NOW)).toBe(0);
  });

  it('skips people who turned it off, are outside the window, or have no device', async () => {
    m.allowedIds.mockReturnValue(['111', '222', '333']);
    m.prefsForKind.mockResolvedValue([
      { kakaoId: '111', pref: { ...pref(), enabled: false } },
      { kakaoId: '222', pref: pref(420) }, // 07:00, 65분 지남
      { kakaoId: '333', pref: pref() },
    ]);
    m.deviceCount.mockResolvedValue(0);
    const t = await load();
    expect(await t.runTick(NOW)).toBe(0);
    expect(m.deviceCount).toHaveBeenCalledTimes(1);
    expect(m.build).not.toHaveBeenCalled();
  });

  it('adds pending event sends to the count', async () => {
    m.dispatchPending.mockResolvedValueOnce(3);
    const t = await load();
    expect(await t.runTick(NOW)).toBe(5);
  });

  it('prunes old notifications once per KST day', async () => {
    const t = await load();
    await t.runTick(NOW);
    await t.runTick(new Date(NOW.getTime() + 60_000));
    expect(m.pruneNotifications).toHaveBeenCalledTimes(1);
    await t.runTick(new Date('2026-11-27T15:00:00Z')); // 11-28 00:00 KST
    expect(m.pruneNotifications).toHaveBeenCalledTimes(2);
  });

  it('does nothing at all without VAPID keys', async () => {
    m.vapid.mockReturnValue(null);
    const t = await load();
    expect(await t.runTick(NOW)).toBe(0);
    expect(m.closeStale).not.toHaveBeenCalled();
    expect(m.prefsForKind).not.toHaveBeenCalled();
  });

  it('syncs calendars even without VAPID keys, and only after the timed sends otherwise', async () => {
    m.vapid.mockReturnValue(null);
    let t = await load();
    await t.runTick(NOW);
    expect(m.syncCalendarsOnTick).toHaveBeenCalledWith(NOW);
    expect(m.closeStale).not.toHaveBeenCalled();

    m.vapid.mockReturnValue({ publicKey: 'p', privateKey: 'k', subject: 'https://home.example.test' });
    m.syncCalendarsOnTick.mockClear();
    m.dispatchPending.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    t = await load();
    // 정해진 시각의 알림 2건 + 동기화가 넣은 새 일정 알림 1건(같은 틱의 두 번째 dispatchPending)
    expect(await t.runTick(NOW)).toBe(3);
    const syncAt = m.syncCalendarsOnTick.mock.invocationCallOrder[0];
    expect(Math.max(...m.deliver.mock.invocationCallOrder)).toBeLessThan(syncAt);
    expect(m.dispatchPending.mock.invocationCallOrder[1]).toBeGreaterThan(syncAt);
  });

  it('does not let a slow or failing calendar sync hold back the timed sends or throw', async () => {
    let release!: () => void;
    m.syncCalendarsOnTick.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    let t = await load();
    const running = t.runTick(NOW);
    await vi.waitFor(() => expect(m.syncCalendarsOnTick).toHaveBeenCalled());
    // 동기화가 아직 바깥 응답을 기다리는 동안 알림은 이미 나갔다
    expect(m.deliver).toHaveBeenCalledTimes(2);
    release();
    await running;

    m.syncCalendarsOnTick.mockRejectedValueOnce(new Error('구글 장애'));
    t = await load();
    await expect(t.runTick(NOW)).resolves.toBe(2);
    expect(m.pruneNotifications).toHaveBeenCalled();
  });
});

describe('tickOnce', () => {
  it('skips a tick while the previous one is still running', async () => {
    let release!: () => void;
    m.closeStale.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    const t = await load();
    const first = t.tickOnce(NOW);
    await t.tickOnce(NOW);
    expect(m.closeStale).toHaveBeenCalledTimes(1);
    release();
    await first;
    await t.tickOnce(NOW);
    expect(m.closeStale).toHaveBeenCalledTimes(2);
  });

  it('never throws, logs the failure, and lets the next tick run', async () => {
    m.closeStale.mockRejectedValueOnce(new Error('DB 끊김'));
    const t = await load();
    await expect(t.tickOnce(NOW)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith('[notify] 틱 실패', expect.any(Error));
    await t.tickOnce(NOW);
    expect(m.closeStale).toHaveBeenCalledTimes(2);
  });
});

describe('startTick', () => {
  it('runs the first tick after a second, then on each minute boundary plus 5 seconds', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-27T00:00:20Z'));
    const t = await load();
    t.startTick();
    expect(m.closeStale).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(m.closeStale).toHaveBeenCalledTimes(1);
    // 00:00:21 → 다음은 00:01:05
    await vi.advanceTimersByTimeAsync(43_000);
    expect(m.closeStale).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(m.closeStale).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(m.closeStale).toHaveBeenCalledTimes(3);
  });

  it('keeps one timer even when started twice (HMR, double register)', async () => {
    vi.useFakeTimers();
    const t = await load();
    t.startTick();
    const timer = globalThis.__homeNotifyTimer;
    t.startTick();
    expect(globalThis.__homeNotifyTimer).toBe(timer);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(m.closeStale).toHaveBeenCalledTimes(1);
  });

  it('keeps ticking after a tick fails', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-27T00:00:00Z'));
    m.closeStale.mockRejectedValueOnce(new Error('DB 끊김'));
    const t = await load();
    t.startTick();
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(65_000);
    expect(m.closeStale).toHaveBeenCalledTimes(2);
  });
});
