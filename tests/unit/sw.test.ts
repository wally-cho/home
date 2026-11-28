import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

/**
 * 서비스 워커(public/sw.js). 번들되지 않는 일반 스크립트라 파일을 그대로 읽어 가짜
 * ServiceWorkerGlobalScope(`self`) 위에서 돌린다. 리스너를 모아 두고 이벤트를 직접 넣는다.
 * push는 언제나 알림을 띄우고(같은 tag면 renotify), 알림을 누르면 같은 출처로만 간다.
 */

const SRC = readFileSync(fileURLToPath(new URL('../../public/sw.js', import.meta.url)), 'utf8');
const ORIGIN = 'https://home.example.test';

type Listener = (event: unknown) => void;
type Client = { url: string; focus: ReturnType<typeof vi.fn>; navigate: ReturnType<typeof vi.fn> };

function boot(clients: Client[] = []) {
  const listeners: Record<string, Listener> = {};
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: Listener) => {
      listeners[type] = fn;
    },
    skipWaiting: vi.fn(),
    registration: { showNotification: vi.fn(async () => undefined) },
    clients: {
      claim: vi.fn(async () => undefined),
      matchAll: vi.fn(async () => clients),
      openWindow: vi.fn(async () => null),
    },
  };
  vm.runInNewContext(SRC, { self, URL });

  /** 이벤트를 넣고 waitUntil에 걸린 약속을 돌려준다 */
  const fire = (type: string, extra: object): Promise<unknown> => {
    let waited: Promise<unknown> = Promise.resolve(undefined);
    listeners[type]({ ...extra, waitUntil: (p: Promise<unknown>) => (waited = p) });
    return waited;
  };
  return { self, listeners, fire };
}

const pushData = (value: unknown) => ({
  json: () => (typeof value === 'string' ? JSON.parse(value) : value),
  text: () => (typeof value === 'string' ? value : JSON.stringify(value)),
});

const client = (url: string, navigateTo: 'ok' | 'null' | 'reject' = 'ok'): Client => {
  const c: Client = { url, focus: vi.fn(async () => c), navigate: vi.fn() };
  c.navigate.mockImplementation(async () => {
    if (navigateTo === 'reject') throw new Error('navigate refused');
    return navigateTo === 'null' ? null : c;
  });
  return c;
};

let sw: ReturnType<typeof boot>;
beforeEach(() => {
  sw = boot();
});

describe('sw.js lifecycle', () => {
  it('registers install, activate, push and notificationclick listeners', () => {
    expect(Object.keys(sw.listeners).sort()).toEqual(['activate', 'install', 'notificationclick', 'push']);
  });

  it('skips waiting on install so a fixed worker takes over at once', () => {
    sw.listeners.install({});
    expect(sw.self.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it('claims open pages on activate inside waitUntil', async () => {
    await sw.fire('activate', {});
    expect(sw.self.clients.claim).toHaveBeenCalledTimes(1);
  });
});

describe('sw.js push', () => {
  it('shows the payload title, body, tag and same-origin url, and re-alerts for a tag', async () => {
    await sw.fire('push', {
      data: pushData({ title: '새 글 7개', body: '토스 테크 · GeekNews 외', url: '/reading', tag: 'reading.digest' }),
    });
    expect(sw.self.registration.showNotification).toHaveBeenCalledWith('새 글 7개', {
      body: '토스 테크 · GeekNews 외',
      tag: 'reading.digest',
      renotify: true,
      icon: '/icon.png',
      badge: '/icon.png',
      data: { url: '/reading' },
    });
  });

  it('always shows a notification, even for an empty push (iOS drops silent pushes), without renotify', async () => {
    await sw.fire('push', { data: null });
    expect(sw.self.registration.showNotification).toHaveBeenCalledWith(
      'home',
      expect.objectContaining({ body: '', tag: undefined, renotify: false, data: { url: '/' } }),
    );
  });

  it('shows plain text as the body when the payload is not JSON', async () => {
    await sw.fire('push', { data: pushData('그냥 글자') });
    expect(sw.self.registration.showNotification).toHaveBeenCalledWith(
      'home',
      expect.objectContaining({ body: '그냥 글자' }),
    );
  });

  it('falls back to "home" for an empty or non-string title and drops a non-string body or tag', async () => {
    await sw.fire('push', { data: pushData({ title: '', body: 42, tag: 7 }) });
    expect(sw.self.registration.showNotification).toHaveBeenCalledWith(
      'home',
      expect.objectContaining({ body: '', tag: undefined, renotify: false }),
    );
  });

  it('treats an empty tag as no tag', async () => {
    await sw.fire('push', { data: pushData({ title: 't', tag: '' }) });
    expect(sw.self.registration.showNotification).toHaveBeenCalledWith(
      't',
      expect.objectContaining({ tag: undefined, renotify: false }),
    );
  });

  it.each([
    ['an absolute outside url', 'https://evil.example.com/phish'],
    ['a protocol-relative url', '//evil.example.com/phish'],
    ['a backslash url browsers read as outside', '/\\evil.example.com'],
    ['a javascript: url', 'javascript:alert(1)'],
    ['a non-string url', 123],
  ])('replaces %s with the home path', async (_l, url) => {
    await sw.fire('push', { data: pushData({ title: 't', url }) });
    expect(sw.self.registration.showNotification).toHaveBeenCalledWith(
      't',
      expect.objectContaining({ data: { url: '/' } }),
    );
  });

  it('keeps the query and hash of a same-origin path, and reduces a same-origin absolute url to its path', async () => {
    await sw.fire('push', { data: pushData({ title: 'a', url: '/settings?x=1#notify' }) });
    await sw.fire('push', { data: pushData({ title: 'b', url: `${ORIGIN}/todo` }) });
    const urls = sw.self.registration.showNotification.mock.calls.map(
      (c) => ((c as unknown[])[1] as { data: { url: string } }).data.url,
    );
    expect(urls).toEqual(['/settings?x=1#notify', '/todo']);
  });
});

describe('sw.js notificationclick', () => {
  const click = (url?: unknown) => {
    const notification = { close: vi.fn(), data: url === undefined ? undefined : { url } };
    return { notification, done: sw.fire('notificationclick', { notification }) };
  };

  it('closes the notification and opens a new window at the url when no page is open', async () => {
    const { notification, done } = click('/reading');
    await done;
    expect(notification.close).toHaveBeenCalled();
    expect(sw.self.clients.matchAll).toHaveBeenCalledWith({ type: 'window', includeUncontrolled: true });
    expect(sw.self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/reading`);
  });

  it.each([
    ['/reading', `${ORIGIN}/reading`],
    ['/settings?x=1#notify', `${ORIGIN}/settings?x=1#notify`],
    ['/\\evil.example', `${ORIGIN}/`],
    ['//evil.example/x', `${ORIGIN}/`],
    ['https://evil.example/', `${ORIGIN}/`],
    ['javascript:alert(1)', `${ORIGIN}/`],
    [42, `${ORIGIN}/`],
  ])('opens %s as %s (same origin only)', async (url, expected) => {
    await click(url).done;
    expect(sw.self.clients.openWindow).toHaveBeenCalledWith(expected);
  });

  it('moves an open same-origin page to the url and focuses it instead of opening another', async () => {
    const open = client(`${ORIGIN}/wallet`);
    sw = boot([open]);
    await click('/reading').done;
    expect(open.navigate).toHaveBeenCalledWith(`${ORIGIN}/reading`);
    expect(open.focus).toHaveBeenCalled();
    expect(sw.self.clients.openWindow).not.toHaveBeenCalled();
  });

  it('still focuses the page when navigate resolves to null', async () => {
    const open = client(`${ORIGIN}/`, 'null');
    sw = boot([open]);
    await click('/reading').done;
    expect(open.focus).toHaveBeenCalled();
  });

  it('still focuses the page when navigate is refused', async () => {
    const open = client(`${ORIGIN}/`, 'reject');
    sw = boot([open]);
    await click('/reading').done;
    expect(open.focus).toHaveBeenCalled();
  });

  it('ignores windows of another origin and opens its own', async () => {
    const other = client('https://other.example.com/');
    sw = boot([other]);
    await click('/reading').done;
    expect(other.navigate).not.toHaveBeenCalled();
    expect(sw.self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/reading`);
  });

  it('opens the home path when the notification carries no url', async () => {
    await click().done;
    expect(sw.self.clients.openWindow).toHaveBeenLastCalledWith(`${ORIGIN}/`);
  });
});
