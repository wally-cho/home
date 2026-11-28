import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

/**
 * 링크 저장의 제목 가져오기(lib/reading/link.ts의 fetchTitle). 네트워크에 나가지 않는다.
 *
 * node:dns의 lookup과 node:http(s)의 request를 흉내 낸다. 흉내 낸 request는 진짜 Node처럼 연결 직전에
 * 옵션의 `lookup`(link.ts의 safeLookup)을 부르고, 거기서 막히면 연결하지 않고 'error'를 낸다.
 * 그래서 "검사한 IP가 곧 연결하는 IP"인 경로를 그대로 지난다.
 */

type Reply = {
  status?: number;
  headers?: Record<string, string>;
  body?: Buffer | string;
  /** 응답하지 않는다(시간 초과 확인용) */
  hang?: boolean;
};

const m = vi.hoisted(() => ({
  /** 호스트 이름 → 풀린 주소들(없으면 ENOTFOUND) */
  dns: {} as Record<string, { address: string; family: number }[] | Error>,
  /** 주소(href) → 응답 */
  replies: {} as Record<string, Reply>,
  /** 실제로 연결까지 간 주소(lookup을 통과한 것) */
  connected: [] as string[],
  /** lookup을 `all: true`로 부를지 (Node의 autoSelectFamily 경로) */
  lookupAll: true,
  destroyed: 0,
}));

vi.mock('node:dns', () => ({
  lookup: (
    host: string,
    _opts: unknown,
    cb: (err: Error | null, addrs?: { address: string; family: number }[]) => void,
  ) => {
    const r = m.dns[host];
    queueMicrotask(() => {
      if (r instanceof Error) cb(r, undefined);
      else if (!r) cb(Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' }));
      else cb(null, r);
    });
  },
}));

type LookupCb = (err: Error | null) => void;
type FakeOpts = { lookup: (host: string, o: object, cb: LookupCb) => void; signal: AbortSignal };

function fakeRequest(url: URL, opts: FakeOpts, onRes: (res: Readable) => void) {
  const req = new EventEmitter() as EventEmitter & { end: () => void };
  req.end = () => {
    const reply = m.replies[url.href];
    const connect = () => {
      m.connected.push(url.href);
      if (!reply || reply.hang) {
        opts.signal.addEventListener('abort', () => req.emit('error', opts.signal.reason));
        return;
      }
      const raw = typeof reply.body === 'string' ? Buffer.from(reply.body) : (reply.body ?? Buffer.alloc(0));
      const res = Readable.from([raw]) as Readable & { statusCode: number; headers: Record<string, string> };
      const destroy = res.destroy.bind(res);
      res.destroy = ((e?: Error) => {
        m.destroyed++;
        return destroy(e);
      }) as typeof res.destroy;
      res.statusCode = reply.status ?? 200;
      res.headers = reply.headers ?? {};
      onRes(res);
    };
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const lookupOpts = m.lookupAll ? { all: true } : {};
    opts.lookup(host, lookupOpts, (err) => {
      if (err) req.emit('error', err);
      else connect();
    });
  };
  return req;
}

vi.mock('node:http', () => ({ default: { request: fakeRequest } }));
vi.mock('node:https', () => ({ default: { request: fakeRequest } }));

const { fetchTitle } = await import('@/lib/reading/link');
const { extractTitle } = await import('@/lib/reading/text');

const PUBLIC = [{ address: '93.184.216.34', family: 4 }];
const html = (title: string) => `<html><head><title>${title}</title></head><body>본문</body></html>`;
const page = (title: string, headers: Record<string, string> = {}): Reply => ({
  status: 200,
  headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  body: html(title),
});

beforeEach(() => {
  m.dns = { 'blog.example.com': PUBLIC, 'news.example.com': PUBLIC };
  m.replies = {};
  m.connected = [];
  m.lookupAll = true;
  m.destroyed = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fetchTitle - public pages', () => {
  it('reads the <title> of an html page on a public address', async () => {
    m.replies['https://blog.example.com/post'] = page('나래의 글');
    expect(await fetchTitle('https://blog.example.com/post')).toEqual({ blocked: false, title: '나래의 글' });
  });

  it('works when the connection asks lookup for a single address (no all: true)', async () => {
    m.lookupAll = false;
    m.replies['https://blog.example.com/post'] = page('한 주소');
    expect(await fetchTitle('https://blog.example.com/post')).toEqual({ blocked: false, title: '한 주소' });
  });

  it('decodes a gzip-encoded body', async () => {
    m.replies['https://blog.example.com/gz'] = {
      status: 200,
      headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' },
      body: zlib.gzipSync(html('압축된 제목')),
    };
    expect(await fetchTitle('https://blog.example.com/gz')).toEqual({ blocked: false, title: '압축된 제목' });
  });

  it('decodes a brotli-encoded body', async () => {
    m.replies['https://blog.example.com/br'] = {
      status: 200,
      headers: { 'content-type': 'text/html', 'content-encoding': 'br' },
      body: zlib.brotliCompressSync(html('브로틀리')),
    };
    expect(await fetchTitle('https://blog.example.com/br')).toEqual({ blocked: false, title: '브로틀리' });
  });

  it('decodes a deflate-encoded body', async () => {
    m.replies['https://blog.example.com/df'] = {
      status: 200,
      headers: { 'content-type': 'text/html', 'content-encoding': 'deflate' },
      body: zlib.deflateSync(html('디플레이트')),
    };
    expect(await fetchTitle('https://blog.example.com/df')).toEqual({ blocked: false, title: '디플레이트' });
  });

  it('reads the title at the head of a body larger than the 256KB cap and stops there', async () => {
    m.replies['https://blog.example.com/big'] = {
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: html('큰 문서').replace('본문', 'x'.repeat(2 * 1024 * 1024)),
    };
    expect(await fetchTitle('https://blog.example.com/big')).toEqual({ blocked: false, title: '큰 문서' });
    expect(m.destroyed).toBeGreaterThan(0);
  });

  it('does not see a title that only appears after the 256KB cap', async () => {
    m.replies['https://blog.example.com/late'] = {
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: `<html><head>${'<!-- pad -->'.repeat(30_000)}<title>늦은 제목</title></head></html>`,
    };
    expect(await fetchTitle('https://blog.example.com/late')).toEqual({ blocked: false, title: null });
  });

  it('stops inflating a gzip bomb at the cap and still reads the title at its head', async () => {
    m.replies['https://blog.example.com/bomb'] = {
      status: 200,
      headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' },
      body: zlib.gzipSync(Buffer.concat([Buffer.from(html('폭탄 앞 제목')), Buffer.alloc(20 * 1024 * 1024)])),
    };
    const started = Date.now();
    expect(await fetchTitle('https://blog.example.com/bomb')).toEqual({ blocked: false, title: '폭탄 앞 제목' });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('follows a relative redirect on the same host', async () => {
    m.replies['https://blog.example.com/old'] = { status: 301, headers: { location: '/new' } };
    m.replies['https://blog.example.com/new'] = page('옮긴 글');
    expect(await fetchTitle('https://blog.example.com/old')).toEqual({ blocked: false, title: '옮긴 글' });
    expect(m.connected).toEqual(['https://blog.example.com/old', 'https://blog.example.com/new']);
  });

  it('follows up to three redirects and gives up (title null, not blocked) on the fourth', async () => {
    for (let i = 0; i < 5; i++) {
      m.replies[`https://blog.example.com/r${i}`] = { status: 302, headers: { location: `/r${i + 1}` } };
    }
    expect(await fetchTitle('https://blog.example.com/r0')).toEqual({ blocked: false, title: null });
    expect(m.connected).toHaveLength(4);
  });
});

describe('fetchTitle - saved without a title', () => {
  it('returns no title for a redirect without a location', async () => {
    m.replies['https://blog.example.com/x'] = { status: 302 };
    expect(await fetchTitle('https://blog.example.com/x')).toEqual({ blocked: false, title: null });
  });

  it('returns no title for an HTTP error', async () => {
    m.replies['https://blog.example.com/x'] = { status: 404, headers: { 'content-type': 'text/html' }, body: html('없음') };
    expect(await fetchTitle('https://blog.example.com/x')).toEqual({ blocked: false, title: null });
  });

  it('does not read a body that is not html or xml', async () => {
    m.replies['https://blog.example.com/a.png'] = {
      status: 200,
      headers: { 'content-type': 'image/png' },
      body: html('이미지인데 제목'),
    };
    expect(await fetchTitle('https://blog.example.com/a.png')).toEqual({ blocked: false, title: null });
    expect(m.destroyed).toBe(1);
  });

  it('returns no title when the name does not resolve, and logs why', async () => {
    expect(await fetchTitle('https://nowhere.example.com/')).toEqual({ blocked: false, title: null });
    expect(console.warn).toHaveBeenCalledWith(
      '[reading] 링크 제목을 가져오지 못했습니다',
      expect.stringContaining('ENOTFOUND'),
    );
    expect(m.connected).toEqual([]);
  });

  it('returns no title when the name resolves to nothing', async () => {
    m.dns['empty.example.com'] = [];
    expect(await fetchTitle('https://empty.example.com/')).toEqual({ blocked: false, title: null });
    expect(m.connected).toEqual([]);
  });

  it('gives up quietly at the timeout', async () => {
    m.replies['https://blog.example.com/slow'] = { hang: true };
    expect(await fetchTitle('https://blog.example.com/slow', 30)).toEqual({ blocked: false, title: null });
    expect(console.warn).not.toHaveBeenCalled();
  });
});

describe('fetchTitle - SSRF guard at connect time', () => {
  it.each([
    ['a private v4 address', '10.0.0.5', 4],
    ['the EC2 metadata address', '169.254.169.254', 4],
    ['loopback', '127.0.0.1', 4],
    ['v6 loopback', '::1', 6],
    ['a v6 unique local address', 'fd12::1', 6],
    ['a v4-mapped v6 loopback', '::ffff:127.0.0.1', 6],
    ['a hex v4-mapped v6 metadata address', '::ffff:a9fe:a9fe', 6],
    ['a v4-compatible v6 metadata address', '::a9fe:a9fe', 6],
    ['a NAT64 local-use address', '64:ff9b:1::a9fe:a9fe', 6],
    ['a Teredo address (carries v4)', '2001:0:a9fe:a9fe::1', 6],
    ['a 6to4 address (carries v4)', '2002:a9fe:a9fe::1', 6],
    ['a documentation v6 address', '2001:db8::1', 6],
    ['a link-local v6 address with a zone id', 'fe80::1%eth0', 6],
    ['a v6 multicast address', 'ff02::1', 6],
  ])('blocks a name that resolves to %s without connecting', async (_l, address, family) => {
    m.dns['evil.example.com'] = [{ address, family }];
    m.replies['https://evil.example.com/'] = page('닿으면 안 됨');
    expect(await fetchTitle('https://evil.example.com/')).toEqual({ blocked: true });
    expect(m.connected).toEqual([]);
  });

  it('connects to a name that resolves to a global unicast v6 address', async () => {
    m.dns['v6.example.com'] = [{ address: '2606:4700:4700::1111', family: 6 }];
    m.replies['https://v6.example.com/'] = page('IPv6 글');
    expect(await fetchTitle('https://v6.example.com/')).toEqual({ blocked: false, title: 'IPv6 글' });
    expect(m.connected).toEqual(['https://v6.example.com/']);
  });

  it('blocks when any one of several resolved addresses is private', async () => {
    m.dns['mixed.example.com'] = [
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ];
    m.replies['https://mixed.example.com/'] = page('섞인 주소');
    expect(await fetchTitle('https://mixed.example.com/')).toEqual({ blocked: true });
    expect(m.connected).toEqual([]);
  });

  it('blocks a redirect to the metadata IP before requesting it', async () => {
    m.replies['https://blog.example.com/go'] = {
      status: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data/' },
    };
    expect(await fetchTitle('https://blog.example.com/go')).toEqual({ blocked: true });
    expect(m.connected).toEqual(['https://blog.example.com/go']);
  });

  it('blocks a redirect to a name that resolves to a private address', async () => {
    m.dns['inside.example.com'] = [{ address: '192.168.0.10', family: 4 }];
    m.replies['https://blog.example.com/go'] = { status: 307, headers: { location: 'https://inside.example.com/admin' } };
    m.replies['https://inside.example.com/admin'] = page('내부');
    expect(await fetchTitle('https://blog.example.com/go')).toEqual({ blocked: true });
    expect(m.connected).toEqual(['https://blog.example.com/go']);
  });

  it.each([
    ['a non-http scheme', 'file:///etc/passwd'],
    ['a non-default port', 'http://news.example.com:8080/'],
    ['localhost', 'http://localhost/'],
    ['an .internal name', 'http://db.internal/'],
  ])('blocks a redirect to %s', async (_l, location) => {
    m.replies['https://blog.example.com/go'] = { status: 301, headers: { location } };
    expect(await fetchTitle('https://blog.example.com/go')).toEqual({ blocked: true });
    expect(m.connected).toEqual(['https://blog.example.com/go']);
  });

  it('does not log a blocked address as a failure', async () => {
    m.dns['evil.example.com'] = [{ address: '10.0.0.1', family: 4 }];
    await fetchTitle('https://evil.example.com/');
    expect(console.warn).not.toHaveBeenCalled();
  });
});

describe('extractTitle on hostile markup', () => {
  it.each([
    ['many unclosed meta tags', '<meta property="og:title" '.repeat(20_000)],
    ['an unclosed title with a huge tail', '<title>' + 'a'.repeat(300_000)],
    ['many title openers without a close', '<title '.repeat(40_000)],
    ['a meta tag with a very long attribute', '<meta ' + 'x="y" '.repeat(50_000) + '>'],
  ])('stays fast on %s', (_l, input) => {
    const started = performance.now();
    extractTitle(input);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it('cuts an unclosed title instead of reading the whole page', () => {
    const t = extractTitle('<title>' + '가'.repeat(10_000));
    expect(t).not.toBeNull();
    expect([...(t as string)].length).toBeLessThanOrEqual(201);
  });
});
