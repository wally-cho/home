import { afterEach, describe, expect, it, vi } from 'vitest';
import { feedBySlug } from '@/lib/reading/catalog';
import { MAX_BYTES, fetchFeed, normalizeFeed } from '@/lib/reading/fetch';

/**
 * 피드 가져오기의 갈래 중 reading-pure.test.ts가 안 보는 것. fetch는 흉내 낸다(네트워크에 나가지 않는다).
 */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const feed = feedBySlug('woowahan')!;
const none = { etag: null, lastModified: null };
const signal = () => AbortSignal.timeout(2000);

describe('fetchFeed limits', () => {
  it('stops a streamed body past 5MB even without content-length, and cancels the stream', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        sent++;
        c.enqueue(chunk);
      },
      cancel,
    });
    vi.stubGlobal('fetch', async () => new Response(body, { status: 200 }));
    await expect(fetchFeed(feed, none, signal())).rejects.toThrow('응답이 너무 큽니다');
    expect(cancel).toHaveBeenCalled();
    expect(sent).toBeLessThanOrEqual(MAX_BYTES / chunk.byteLength + 2);
  });

  it('reads a body of exactly 5MB', async () => {
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array(MAX_BYTES).fill(0x20), { status: 200 }));
    const res = await fetchFeed(feed, none, signal());
    expect(res.status).toBe(200);
  });

  it('fails a redirect without a location', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 302 }));
    await expect(fetchFeed(feed, none, signal())).rejects.toThrow('리디렉션이 너무 많습니다');
  });

  it('gives up after three same-host redirects', async () => {
    let n = 0;
    const f = vi.fn(async () => new Response(null, { status: 302, headers: { location: `/feed-${++n}` } }));
    vi.stubGlobal('fetch', f);
    await expect(fetchFeed(feed, none, signal())).rejects.toThrow('리디렉션이 너무 많습니다');
    expect(f).toHaveBeenCalledTimes(4);
  });

  it('sends the conditional headers only to the first address, not to where it redirects', async () => {
    const f = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) =>
      url.endsWith('/feed/')
        ? new Response(null, { status: 302, headers: { location: '/feed' } })
        : new Response('<rss/>', { status: 200 }),
    );
    vi.stubGlobal('fetch', f);
    await fetchFeed(feed, { etag: '"abc"', lastModified: 'Fri, 27 Nov 2026 00:00:00 GMT' }, signal());
    const second = f.mock.calls[1][1]?.headers as Record<string, string>;
    expect(second['if-none-match']).toBeUndefined();
    expect(second['if-modified-since']).toBeUndefined();
  });

  it('does not log a temporary redirect as a moved feed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', async (url: string) =>
      url.endsWith('/feed/')
        ? new Response(null, { status: 307, headers: { location: '/feed' } })
        : new Response('<rss/>', { status: 200 }),
    );
    await fetchFeed(feed, none, signal());
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps the validators the server sends, cut to the column sizes', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response('<rss/>', {
          status: 200,
          headers: { etag: `"${'e'.repeat(300)}"`, 'last-modified': 'L'.repeat(100) },
        }),
    );
    const res = await fetchFeed(feed, none, signal());
    if (res.status !== 200) throw new Error('200이어야 한다');
    expect(res.etag).toHaveLength(200);
    expect(res.lastModified).toHaveLength(64);
  });
});

describe('normalizeFeed edge cases', () => {
  const now = new Date('2026-11-27T03:00:00Z');

  it('uses the description as a short title when an RSS item has no title, and skips items with neither', () => {
    const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>
      <item><description>&lt;p&gt;나래가 쓴 짧은 메모 글&lt;/p&gt;</description><link>https://a.example.com/1</link></item>
      <item><link>https://a.example.com/2</link></item>
    </channel></rss>`;
    const items = normalizeFeed(rss, 'https://a.example.com/feed', now);
    expect(items.map((i) => i.title)).toEqual(['나래가 쓴 짧은 메모 글']);
  });

  it('uses a permalink guid as the link when an RSS item has no link, but not a non-permalink guid', () => {
    const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>
      <item><title>퍼머링크</title><guid>https://a.example.com/p/1</guid></item>
      <item><title>아님</title><guid isPermaLink="false">https://a.example.com/p/2</guid></item>
    </channel></rss>`;
    const items = normalizeFeed(rss, 'https://a.example.com/feed', now);
    expect(items.map((i) => [i.title, i.url])).toEqual([['퍼머링크', 'https://a.example.com/p/1']]);
  });

  it('falls back to the first atom link when none is alternate, and to updated when published is missing', () => {
    const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>t</title>
      <entry><title>아톰 글</title><id>urn:1</id><link rel="related" href="https://b.example.com/x"/>
        <updated>2026-11-26T00:00:00Z</updated></entry>
    </feed>`;
    const [item] = normalizeFeed(atom, 'https://b.example.com/feed', now);
    expect(item).toMatchObject({ title: '아톰 글', url: 'https://b.example.com/x', publishedAt: '2026-11-26 00:00:00' });
  });

  it('reads a json feed item with external_url and date_modified', () => {
    const json = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 't',
      items: [{ id: '1', title: '제이슨', external_url: 'https://c.example.com/y', date_modified: '2026-11-25T00:00:00Z' }],
    });
    const [item] = normalizeFeed(json, 'https://c.example.com/feed.json', now);
    expect(item).toMatchObject({ title: '제이슨', url: 'https://c.example.com/y', publishedAt: '2026-11-25 00:00:00' });
  });

  it('keeps the feed order for items without dates', () => {
    const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>
      <item><title>첫째</title><link>https://a.example.com/1</link></item>
      <item><title>둘째</title><link>https://a.example.com/2</link></item>
      <item><title>셋째</title><link>https://a.example.com/3</link></item>
    </channel></rss>`;
    const items = normalizeFeed(rss, 'https://a.example.com/feed', now);
    expect(items.map((i) => i.title)).toEqual(['첫째', '둘째', '셋째']);
    expect(items.every((i) => i.publishedAt === null && i.sortAt === '2026-11-27 03:00:00')).toBe(true);
  });
});
