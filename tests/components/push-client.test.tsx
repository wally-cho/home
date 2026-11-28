import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 웹 푸시의 브라우저 쪽(components/platform/push-client.ts). jsdom에는 서비스 워커·PushManager·
 * Notification이 없어서 테스트마다 가짜를 깐다. `resyncPush`는 모듈 안의 깃발로 앱을 열 때 한 번만
 * 돌므로 테스트마다 모듈을 새로 불러온다.
 */

const m = vi.hoisted(() => ({
  savePushSubscription: vi.fn(),
  deletePushSubscription: vi.fn(),
}));
vi.mock('@/lib/actions', () => ({
  savePushSubscription: m.savePushSubscription,
  deletePushSubscription: m.deletePushSubscription,
}));

const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1',
  ipadDesktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
};

/** 옛 구독이 쓰던 applicationServerKey */
const OLD_KEY = new Uint8Array([1, 2, 3]).buffer;

type FakeSub = {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer | null };
  toJSON: () => { endpoint?: string; keys?: { p256dh: string; auth: string } };
  unsubscribe: ReturnType<typeof vi.fn>;
};

const endpointOf = (n: number | string) => `https://fcm.googleapis.com/fcm/send/device-${n}`;

const fakeSub = (n: number | string = 1, key: ArrayBuffer | null = OLD_KEY): FakeSub => ({
  endpoint: endpointOf(n),
  options: { applicationServerKey: key },
  toJSON: () => ({ endpoint: endpointOf(n), keys: { p256dh: 'p256dh-key', auth: 'auth-key' } }),
  unsubscribe: vi.fn(async () => true),
});

type Env = {
  ua?: string;
  touch?: number;
  standalone?: boolean;
  displayStandalone?: boolean;
  push?: boolean;
  sw?: boolean;
  permission?: NotificationPermission | null;
  /** 등록된 서비스 워커가 있나 */
  registered?: boolean;
  /** 그 워커에 이미 구독이 있나 */
  sub?: FakeSub | null;
};

const env = {
  register: vi.fn(),
  getRegistration: vi.fn(),
  getSubscription: vi.fn(),
  subscribe: vi.fn(),
  requestPermission: vi.fn(),
  matchMedia: vi.fn(),
};

const touched: [object, string][] = [];
function define(target: object, key: string, value: unknown) {
  Object.defineProperty(target, key, { value, configurable: true, writable: true });
  touched.push([target, key]);
}

function setup(e: Env = {}) {
  const sub = e.sub === undefined ? null : e.sub;
  define(navigator, 'userAgent', e.ua ?? UA.android);
  define(navigator, 'maxTouchPoints', e.touch ?? 0);
  if (e.standalone !== undefined) define(navigator, 'standalone', e.standalone);
  env.getSubscription.mockResolvedValue(sub);
  const reg = { pushManager: { getSubscription: env.getSubscription, subscribe: env.subscribe } };
  env.register.mockResolvedValue(reg);
  env.getRegistration.mockResolvedValue(e.registered === false ? undefined : reg);
  env.subscribe.mockResolvedValue(fakeSub(9));
  if (e.sw !== false) {
    define(navigator, 'serviceWorker', {
      register: env.register,
      getRegistration: env.getRegistration,
      ready: Promise.resolve(reg),
    });
  }
  if (e.push !== false) define(window, 'PushManager', class {});
  if (e.permission !== null) {
    define(window, 'Notification', {
      permission: e.permission ?? 'default',
      requestPermission: env.requestPermission,
    });
  }
  env.matchMedia.mockReturnValue({ matches: e.displayStandalone ?? false });
  define(window, 'matchMedia', env.matchMedia);
}

async function load() {
  vi.resetModules();
  return import('@/components/platform/push-client');
}

const saved = (data: unknown = undefined) => ({ ok: true, data });
const RESUBSCRIBE = saved({ resubscribe: true });
const savedEndpoints = () => m.savePushSubscription.mock.calls.map((c) => (c[0] as { endpoint: string }).endpoint);

beforeEach(() => {
  for (const f of [...Object.values(m), ...Object.values(env)]) f.mockReset();
  m.savePushSubscription.mockResolvedValue(saved());
  m.deletePushSubscription.mockResolvedValue(saved());
  env.requestPermission.mockResolvedValue('granted');
});

afterEach(() => {
  for (const [target, key] of touched.splice(0)) delete (target as Record<string, unknown>)[key];
  vi.restoreAllMocks();
});

describe('deviceState', () => {
  it('is nokey when the server has no public key, without touching the browser', async () => {
    setup();
    const p = await load();
    expect(await p.deviceState(null)).toBe('nokey');
    expect(env.getRegistration).not.toHaveBeenCalled();
  });

  it('is ios on an iPhone in Safari even though PushManager is missing there', async () => {
    setup({ ua: UA.iphone, push: false, permission: null });
    const p = await load();
    expect(await p.deviceState('BKey')).toBe('ios');
  });

  it('treats an iPad that calls itself a Mac (touch points) as iOS', async () => {
    setup({ ua: UA.ipadDesktop, touch: 5, push: false });
    const p = await load();
    expect(await p.deviceState('BKey')).toBe('ios');
  });

  it('lets an iPhone home screen app through (display-mode: standalone)', async () => {
    setup({ ua: UA.iphone, displayStandalone: true, permission: 'granted', sub: fakeSub() });
    const p = await load();
    expect(await p.deviceState('BKey')).toBe('on');
    expect(env.matchMedia).toHaveBeenCalledWith('(display-mode: standalone)');
  });

  it('lets an iPhone home screen app through (navigator.standalone)', async () => {
    setup({ ua: UA.iphone, standalone: true, permission: 'default' });
    const p = await load();
    expect(await p.deviceState('BKey')).toBe('default');
  });

  it('is unsupported on a desktop browser without PushManager', async () => {
    setup({ ua: UA.mac, push: false });
    const p = await load();
    expect(await p.deviceState('BKey')).toBe('unsupported');
  });

  it('is unsupported without a service worker', async () => {
    setup({ sw: false });
    const p = await load();
    expect(await p.deviceState('BKey')).toBe('unsupported');
  });

  it('is denied when permission was refused', async () => {
    setup({ permission: 'denied' });
    const p = await load();
    expect(await p.deviceState('BKey')).toBe('denied');
  });

  it('is default before asking, and never asks by itself', async () => {
    setup({ permission: 'default' });
    const p = await load();
    expect(await p.deviceState('BKey')).toBe('default');
    expect(env.requestPermission).not.toHaveBeenCalled();
  });

  it('is on when permission is granted and this device has a subscription', async () => {
    setup({ permission: 'granted', sub: fakeSub() });
    const p = await load();
    expect(await p.deviceState('BKey')).toBe('on');
    expect(env.getRegistration).toHaveBeenCalledWith('/');
  });

  it('is lost when permission is granted but the worker has no subscription', async () => {
    setup({ permission: 'granted', sub: null });
    const p = await load();
    expect(await p.deviceState('BKey')).toBe('lost');
  });

  it('is lost when permission is granted but no worker is registered, and does not register one', async () => {
    setup({ permission: 'granted', registered: false });
    const p = await load();
    expect(await p.deviceState('BKey')).toBe('lost');
    expect(env.register).not.toHaveBeenCalled();
  });
});

describe('askPermission', () => {
  it('calls requestPermission synchronously so it stays inside the tap gesture', async () => {
    setup({ permission: 'default' });
    const p = await load();
    const answer = p.askPermission();
    // 아직 아무것도 await하지 않았는데 이미 불렸다
    expect(env.requestPermission).toHaveBeenCalledTimes(1);
    expect(await answer).toBe('granted');
  });
});

describe('subscribeDevice', () => {
  it('registers /sw.js at the root scope without the HTTP cache', async () => {
    setup({ permission: 'granted' });
    const p = await load();
    await p.subscribeDevice('-_8AAQ');
    expect(env.register).toHaveBeenCalledWith('/sw.js', { scope: '/', updateViaCache: 'none' });
  });

  it('subscribes with userVisibleOnly and the base64url public key decoded to bytes', async () => {
    setup({ permission: 'granted' });
    const p = await load();
    await p.subscribeDevice('-_8AAQ');
    const opts = env.subscribe.mock.calls[0][0] as { userVisibleOnly: boolean; applicationServerKey: Uint8Array };
    expect(opts.userVisibleOnly).toBe(true);
    expect([...opts.applicationServerKey]).toEqual([0xfb, 0xff, 0x00, 0x01]);
  });

  it('saves the new subscription with this device label', async () => {
    setup({ permission: 'granted' });
    const p = await load();
    await p.subscribeDevice('-_8AAQ');
    expect(m.savePushSubscription).toHaveBeenCalledWith(
      { endpoint: endpointOf(9), keys: { p256dh: 'p256dh-key', auth: 'auth-key' } },
      'Android',
    );
  });

  it('reuses an existing browser subscription instead of making another', async () => {
    setup({ permission: 'granted', sub: fakeSub(3) });
    const p = await load();
    await p.subscribeDevice('-_8AAQ');
    expect(env.subscribe).not.toHaveBeenCalled();
    expect(savedEndpoints()).toEqual([endpointOf(3)]);
  });

  it('falls back to the subscription endpoint and empty keys when toJSON leaves them out', async () => {
    const bare = { ...fakeSub(4), toJSON: () => ({}) };
    setup({ permission: 'granted', sub: bare });
    const p = await load();
    await p.subscribeDevice('-_8AAQ');
    expect(m.savePushSubscription.mock.calls[0][0]).toEqual({
      endpoint: bare.endpoint,
      keys: { p256dh: '', auth: '' },
    });
  });

  it('throws the server message when the server refuses the subscription', async () => {
    setup({ permission: 'granted' });
    m.savePushSubscription.mockResolvedValue({ ok: false, error: '알림 서버 주소가 아닙니다' });
    const p = await load();
    await expect(p.subscribeDevice('-_8AAQ')).rejects.toThrow('알림 서버 주소가 아닙니다');
  });

  it('renews right away when the server says the new subscription is already dead', async () => {
    const first = fakeSub('first');
    const second = fakeSub('second');
    setup({ permission: 'granted', sub: null });
    env.subscribe.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    m.savePushSubscription.mockResolvedValueOnce(RESUBSCRIBE).mockResolvedValueOnce(saved());
    const p = await load();
    await p.subscribeDevice('AQID');
    expect(first.unsubscribe).toHaveBeenCalledTimes(1);
    expect(savedEndpoints()).toEqual([endpointOf('first'), endpointOf('second')]);
  });

  it.each([
    ['iPhone', UA.iphone, 0],
    ['iPad', UA.ipadDesktop, 5],
    ['Mac', UA.mac, 0],
    ['Windows', UA.windows, 0],
    ['브라우저', UA.linux, 0],
  ])('labels the device %s', async (label, ua, touch) => {
    setup({ ua, touch, standalone: true, permission: 'granted' });
    const p = await load();
    await p.subscribeDevice('-_8AAQ');
    expect(m.savePushSubscription.mock.calls[0][1]).toBe(label);
  });
});

describe('deviceEndpoint', () => {
  it('returns this device endpoint, or undefined without a subscription', async () => {
    setup({ permission: 'granted', sub: fakeSub(5) });
    const p = await load();
    expect(await p.deviceEndpoint()).toBe(endpointOf(5));
    env.getSubscription.mockResolvedValue(null);
    expect(await p.deviceEndpoint()).toBeUndefined();
  });
});

describe('unsubscribeDevice (turning this device off)', () => {
  it('unsubscribes in the browser and deletes the same endpoint on the server', async () => {
    const s = fakeSub(6);
    setup({ permission: 'granted', sub: s });
    const p = await load();
    await p.unsubscribeDevice();
    expect(s.unsubscribe).toHaveBeenCalledTimes(1);
    expect(m.deletePushSubscription).toHaveBeenCalledWith(s.endpoint);
  });

  it('does nothing when this device has no subscription', async () => {
    setup({ permission: 'granted', sub: null });
    const p = await load();
    await p.unsubscribeDevice();
    expect(m.deletePushSubscription).not.toHaveBeenCalled();
  });

  it('throws when the server cannot delete it', async () => {
    setup({ permission: 'granted', sub: fakeSub(7) });
    m.deletePushSubscription.mockResolvedValue({ ok: false, error: '지우지 못했습니다' });
    const p = await load();
    await expect(p.unsubscribeDevice()).rejects.toThrow('지우지 못했습니다');
  });
});

describe('resyncPush (on app open)', () => {
  it('re-registers the worker and saves the existing subscription again', async () => {
    setup({ permission: 'granted', sub: fakeSub(8) });
    const p = await load();
    await p.resyncPush();
    expect(env.register).toHaveBeenCalledWith('/sw.js', { scope: '/', updateViaCache: 'none' });
    expect(m.savePushSubscription).toHaveBeenCalledWith(
      { endpoint: endpointOf(8), keys: { p256dh: 'p256dh-key', auth: 'auth-key' } },
      'Android',
    );
  });

  it('runs once per app open even if several shells call it', async () => {
    setup({ permission: 'granted', sub: fakeSub(8) });
    const p = await load();
    await Promise.all([p.resyncPush(), p.resyncPush()]);
    await p.resyncPush();
    expect(m.savePushSubscription).toHaveBeenCalledTimes(1);
  });

  it('does not ask for permission or register when permission is not granted', async () => {
    setup({ permission: 'default', sub: fakeSub(8) });
    const p = await load();
    await p.resyncPush();
    expect(env.requestPermission).not.toHaveBeenCalled();
    expect(env.register).not.toHaveBeenCalled();
    expect(m.savePushSubscription).not.toHaveBeenCalled();
  });

  it('does nothing on a browser without push', async () => {
    setup({ push: false });
    const p = await load();
    await p.resyncPush();
    expect(env.register).not.toHaveBeenCalled();
  });

  it('registers but saves nothing when granted without a subscription', async () => {
    setup({ permission: 'granted', sub: null });
    const p = await load();
    await p.resyncPush();
    expect(env.register).toHaveBeenCalled();
    expect(m.savePushSubscription).not.toHaveBeenCalled();
  });

  it('swallows a failure and logs it (next open tries again)', async () => {
    setup({ permission: 'granted', sub: fakeSub(8) });
    m.savePushSubscription.mockResolvedValue({ ok: false, error: '실패' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const p = await load();
    await expect(p.resyncPush()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('[push] 이 기기 구독을 맞추지 못했습니다', expect.any(Error));
  });
});

describe('renewing a subscription the server marked gone', () => {
  it('unsubscribes the dead one and re-subscribes once with the old key', async () => {
    const old = fakeSub('old');
    setup({ permission: 'granted', sub: old });
    env.subscribe.mockResolvedValue(fakeSub('new'));
    m.savePushSubscription.mockResolvedValueOnce(RESUBSCRIBE).mockResolvedValueOnce(saved());
    const p = await load();
    await p.resyncPush();
    expect(old.unsubscribe).toHaveBeenCalledTimes(1);
    expect(env.subscribe).toHaveBeenCalledTimes(1);
    expect(env.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: OLD_KEY });
    expect(savedEndpoints()).toEqual([endpointOf('old'), endpointOf('new')]);
  });

  it('does not loop when the fresh subscription is also answered with resubscribe', async () => {
    const fresh = fakeSub('new');
    setup({ permission: 'granted', sub: fakeSub('old') });
    env.subscribe.mockResolvedValue(fresh);
    m.savePushSubscription.mockResolvedValue(RESUBSCRIBE);
    const p = await load();
    await p.resyncPush();
    expect(m.savePushSubscription).toHaveBeenCalledTimes(2);
    expect(env.subscribe).toHaveBeenCalledTimes(1);
    expect(fresh.unsubscribe).not.toHaveBeenCalled();
  });

  it('only drops the dead subscription when its key is unknown, leaving the device lost (다시 연결)', async () => {
    const old = fakeSub('old', null);
    setup({ permission: 'granted', sub: old });
    old.unsubscribe.mockImplementation(async () => {
      env.getSubscription.mockResolvedValue(null);
      return true;
    });
    m.savePushSubscription.mockResolvedValue(RESUBSCRIBE);
    const p = await load();
    await p.resyncPush();
    expect(old.unsubscribe).toHaveBeenCalledTimes(1);
    expect(env.subscribe).not.toHaveBeenCalled();
    expect(m.savePushSubscription).toHaveBeenCalledTimes(1);
    expect(await p.deviceState('BKey')).toBe('lost');
  });

  it('ignores any other data the server returns', async () => {
    const old = fakeSub('old');
    setup({ permission: 'granted', sub: old });
    m.savePushSubscription.mockResolvedValue(saved({ resubscribe: 'yes' }));
    const p = await load();
    await p.resyncPush();
    expect(old.unsubscribe).not.toHaveBeenCalled();
    expect(env.subscribe).not.toHaveBeenCalled();
  });
});
