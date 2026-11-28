import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUNDLES, CATEGORIES, FEEDS, LINK_SLUG, bundleSlugs, feedBySlug } from '@/lib/reading/catalog';
import {
  canonicalUrl,
  clip,
  decodeBytes,
  decodeEntities,
  extractTitle,
  hostLabel,
  httpUrl,
  parseFeedDate,
  plainText,
} from '@/lib/reading/text';
import { allowedFeedUrl, fetchFeed, normalizeFeed, ITEMS_PER_FETCH } from '@/lib/reading/fetch';
import { checkLinkUrl, fetchTitle, isBlockedIp } from '@/lib/reading/link';
import { isPushEndpoint, parseLinkUrl, parseNotifyPref, parsePushSubscription, parseSlugList } from '@/lib/validate';

/**
 * 읽을거리의 순수 함수. 네트워크에 나가지 않는다 - fetch는 흉내 낸다.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('catalog', () => {
  it('has unique slugs, https feed urls, known categories, and never uses the link slug', () => {
    const slugs = FEEDS.map((f) => f.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs).not.toContain(LINK_SLUG);
    const cats = new Set(CATEGORIES.map((c) => c.key));
    for (const f of FEEDS) {
      expect(f.slug).toMatch(/^[a-z0-9][a-z0-9-]{0,39}$/);
      expect(new URL(f.url).protocol).toBe('https:');
      expect(new URL(f.site).protocol).toBe('https:');
      expect(cats.has(f.category)).toBe(true);
      expect(f.name.length).toBeGreaterThan(0);
    }
  });

  it('writes the display rate as 주/월/하루 N건 so the screen can tell feeds over the 3-a-day cap', () => {
    for (const f of FEEDS) if (f.rate !== undefined) expect(f.rate).toMatch(/^(하루|주|월) \d+건$/);
    expect(feedBySlug('bloter')!.rate).toBe('하루 50건');
  });

  it('fills every category and every bundle', () => {
    for (const c of CATEGORIES) expect(FEEDS.some((f) => f.category === c.key)).toBe(true);
    expect(BUNDLES.map((b) => b.key)).toEqual(['design', 'backend', 'both']);
    for (const b of BUNDLES) expect(bundleSlugs(b.key).length).toBeGreaterThan(0);
  });

  it('gives each person their bundle plus the shared feeds, and both = all bundled feeds', () => {
    const design = bundleSlugs('design');
    const backend = bundleSlugs('backend');
    const both = bundleSlugs('both');
    const shared = FEEDS.filter((f) => f.bundle === 'both').map((f) => f.slug);
    for (const s of shared) {
      expect(design).toContain(s);
      expect(backend).toContain(s);
    }
    expect(design.every((s) => feedBySlug(s)!.bundle !== 'backend')).toBe(true);
    expect(new Set(both)).toEqual(new Set([...design, ...backend]));
  });
});

describe('text cleanup', () => {
  it('strips tags, scripts, entities and double-encoded tags into one line', () => {
    expect(plainText('한글 <b>제목</b>', 200)).toBe('한글 제목');
    expect(plainText('<p>a</p><script>alert(1)</script><p>b &amp; c</p>', 200)).toBe('a b & c');
    expect(plainText('Hi &lt;b&gt;bold&lt;/b&gt; &#39;x&#39; &#x2764;', 200)).toBe("Hi bold 'x' ❤");
    expect(plainText('a\u0008b\n\n  c', 200)).toBe('a b c');
  });

  it('clips by characters with an ellipsis', () => {
    expect(clip('가나다라마', 3)).toBe('가나…');
    expect(clip('가나다', 3)).toBe('가나다');
    expect(plainText('x'.repeat(300), 200)).toHaveLength(200);
  });

  it('leaves unknown entities alone', () => {
    expect(decodeEntities('&foo; &amp; &#0;')).toBe('&foo; & &#0;');
  });
});

describe('urls', () => {
  it('resolves relative links and keeps only http(s)', () => {
    expect(httpUrl('/p/1', 'https://a.com/feed')).toBe('https://a.com/p/1');
    expect(httpUrl('javascript:alert(1)', 'https://a.com/')).toBeNull();
    expect(httpUrl('data:text/html,x')).toBeNull();
    expect(httpUrl('https://user:pw@a.com/')).toBeNull();
    expect(httpUrl(`https://a.com/${'x'.repeat(800)}`)).toBeNull();
    expect(httpUrl(42)).toBeNull();
  });

  it('drops the fragment and utm tail when deciding sameness', () => {
    expect(canonicalUrl('https://a.com/p?id=1&utm_source=x&UTM_medium=y#top')).toBe('https://a.com/p?id=1');
    expect(hostLabel('https://www.example.com/a')).toBe('example.com');
  });
});

describe('feed dates', () => {
  it('reads RFC 822, ISO 8601, a nonstandard offset, and a bare local time as KST', () => {
    expect(parseFeedDate('Fri, 27 Nov 2026 09:00:00 +0900')?.toISOString()).toBe('2026-11-27T00:00:00.000Z');
    expect(parseFeedDate('2026-11-20T01:00:00Z')?.toISOString()).toBe('2026-11-20T01:00:00.000Z');
    expect(parseFeedDate('2026-11-20 22:31:03 -0500')?.toISOString()).toBe('2026-11-21T03:31:03.000Z');
    expect(parseFeedDate('2026-11-27 09:00:00')?.toISOString()).toBe('2026-11-27T00:00:00.000Z');
    expect(parseFeedDate('2026-11-27')?.toISOString()).toBe('2026-11-26T15:00:00.000Z');
    expect(parseFeedDate('어제')).toBeNull();
    expect(parseFeedDate(undefined)).toBeNull();
  });
});

describe('decoding bytes', () => {
  const euckr = new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb]); // '한글'

  it('decodes EUC-KR from the header, the XML declaration, and as a fallback for broken utf-8', () => {
    expect(decodeBytes(euckr, 'text/xml; charset=EUC-KR')).toBe('한글');
    expect(decodeBytes(euckr, 'text/xml; charset=cp949')).toBe('한글');
    const xml = new Uint8Array([
      ...new TextEncoder().encode('<?xml version="1.0" encoding="euc-kr"?><t>'),
      ...euckr,
    ]);
    expect(decodeBytes(xml, null)).toContain('<t>한글');
    expect(decodeBytes(euckr, null)).toBe('한글');
  });

  it('strips a utf-8 BOM and reads a meta charset in html', () => {
    expect(decodeBytes(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]), 'text/xml; charset=euc-kr')).toBe('A');
    const html = new Uint8Array([...new TextEncoder().encode('<meta charset="euc-kr"><title>'), ...euckr]);
    expect(decodeBytes(html, 'text/html')).toContain('<title>한글');
  });
});

describe('pathological html stays linear', () => {
  const fast = (fn: () => unknown) => {
    const t = performance.now();
    fn();
    return performance.now() - t;
  };
  const mb = 1024 * 1024;

  it.each([
    ['unclosed tags', '<a'.repeat(mb / 2)],
    ['unclosed scripts', '<script>'.repeat(mb / 8)],
    ['unclosed metas', '<meta'.repeat(mb / 5)],
    ['unclosed titles', '<title>'.repeat(mb / 7)],
    ['nested entities', '&amp;lt;'.repeat(mb / 8)],
  ])('handles 1MB of %s in under 200ms', (_name, input) => {
    expect(fast(() => plainText(input, 200))).toBeLessThan(200);
    expect(fast(() => extractTitle(input))).toBeLessThan(200);
  });

  it('still finds a title after a long head and drops an unclosed script tail', () => {
    expect(extractTitle(`<head>${'<meta name="x" content="y">'.repeat(1000)}<title>찾음</title>`)).toBe('찾음');
    expect(plainText('앞 <script>alert(1)', 200)).toBe('앞');
    expect(plainText('a<br>b</p>c<span>d</span>', 200)).toBe('a b cd');
  });
});

describe('page title', () => {
  it('prefers og:title in either attribute order, falls back to <title>', () => {
    expect(extractTitle('<meta content="OG &amp; 제목" property="og:title"><title>x</title>')).toBe('OG & 제목');
    expect(extractTitle("<meta property='og:title' content='작은따옴표'>")).toBe('작은따옴표');
    expect(extractTitle('<head><title>\n  그냥 제목 \n</title></head>')).toBe('그냥 제목');
    expect(extractTitle('<p>없음</p>')).toBeNull();
  });
});

describe('normalizeFeed', () => {
  const now = new Date('2026-11-28T00:00:00Z');

  it('flattens rss items: relative links, guid, dates, future dates pressed to now', () => {
    const rss = `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>T</title>
      <item><title><![CDATA[한글 <b>제목</b>]]></title><link>/p/1</link><guid isPermaLink="false">g1</guid><pubDate>Fri, 27 Nov 2026 09:00:00 +0900</pubDate></item>
      <item><title>dc 날짜</title><link>https://a.com/2</link><dc:date>2026-11-20T01:00:00Z</dc:date></item>
      <item><title>미래</title><link>https://a.com/3</link><pubDate>Mon, 30 Nov 2026 00:00:00 +0000</pubDate></item>
      <item><title>나쁜 링크</title><link>javascript:alert(1)</link></item>
      <item><title>guid만</title><guid isPermaLink="false">not-a-url</guid></item>
    </channel></rss>`;
    const items = normalizeFeed(rss, 'https://a.com/feed', now);
    expect(items.map((i) => [i.title, i.url, i.publishedAt, i.sortAt])).toEqual([
      ['미래', 'https://a.com/3', null, '2026-11-28 00:00:00'],
      ['한글 제목', 'https://a.com/p/1', '2026-11-27 00:00:00', '2026-11-27 00:00:00'],
      ['dc 날짜', 'https://a.com/2', '2026-11-20 01:00:00', '2026-11-20 01:00:00'],
    ]);
    expect(items[1].guidHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('reads atom (alternate link, published), json feed, and rdf', () => {
    const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><id>x</id>
      <entry><title type="html">Atom &amp;lt;b&amp;gt;글&amp;lt;/b&amp;gt;</title><id>tag:1</id>
        <link rel="self" href="/self"/><link rel="alternate" href="/a/1"/>
        <published>2026-11-25T00:00:00Z</published><updated>2026-11-26T00:00:00Z</updated></entry></feed>`;
    expect(normalizeFeed(atom, 'https://b.com/atom', now).map((i) => [i.title, i.url, i.sortAt])).toEqual([
      ['Atom 글', 'https://b.com/a/1', '2026-11-25 00:00:00'],
    ]);
    const json = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'J',
      items: [{ id: '1', url: 'https://j.com/1', title: 'j1', date_published: '2026-11-25T00:00:00Z' }],
    });
    expect(normalizeFeed(json, 'https://j.com/feed.json', now).map((i) => i.title)).toEqual(['j1']);
    const rdf = `<?xml version="1.0"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <channel rdf:about="x"><title>R</title><link>https://r.com</link></channel>
      <item rdf:about="https://r.com/1"><title>r1</title><link>https://r.com/1</link><dc:date>2026-11-25T00:00:00Z</dc:date></item></rdf:RDF>`;
    expect(normalizeFeed(rdf, 'https://r.com/rss', now).map((i) => i.url)).toEqual(['https://r.com/1']);
  });

  it('keeps only the newest 30, drops items older than 60 days, and dedupes inside one fetch', () => {
    const rows = Array.from({ length: 40 }, (_, i) => {
      const d = new Date(now.getTime() - i * 3600_000).toUTCString();
      return `<item><title>글 ${i}</title><link>https://a.com/${i}</link><pubDate>${d}</pubDate></item>`;
    });
    rows.push('<item><title>오래됨</title><link>https://a.com/old</link><pubDate>Mon, 01 Sep 2026 00:00:00 +0000</pubDate></item>');
    rows.push('<item><title>같은 글</title><link>https://a.com/0?utm_source=x</link></item>');
    const items = normalizeFeed(`<rss version="2.0"><channel><title>t</title>${rows.join('')}</channel></rss>`, 'https://a.com/', now);
    expect(items).toHaveLength(ITEMS_PER_FETCH);
    // utm 꼬리만 다른 주소는 같은 글이다 - 먼저 나온 것만 남는다
    expect(items[0].title).toBe('글 0');
    expect(items.map((i) => i.title)).not.toContain('같은 글');
    expect(items.map((i) => i.title)).not.toContain('오래됨');
    expect(items.at(-1)!.title).toBe('글 29');
  });

  it('survives control characters that break strict XML parsers', () => {
    const rss = '<rss version="2.0"><channel><title>t</title><item><title>a\u0008b</title><link>https://a.com/1</link></item></channel></rss>';
    expect(normalizeFeed(rss, 'https://a.com/', now).map((i) => i.title)).toEqual(['ab']);
  });

  it('throws on something that is not a feed', () => {
    expect(() => normalizeFeed('<html><body>hi</body></html>', 'https://a.com/', now)).toThrow();
  });
});

describe('fetchFeed host pinning', () => {
  const feed = feedBySlug('woowahan')!;
  const signal = () => AbortSignal.timeout(2000);

  it('allows only https on the catalog host and its aliases', () => {
    expect(allowedFeedUrl(feed, new URL('https://techblog.woowahan.com/feed/'))).toBe(true);
    expect(allowedFeedUrl(feed, new URL('http://techblog.woowahan.com/feed/'))).toBe(false);
    expect(allowedFeedUrl(feed, new URL('https://evil.com/feed/'))).toBe(false);
    expect(allowedFeedUrl(feed, new URL('https://techblog.woowahan.com:8443/'))).toBe(false);
    const latent = feedBySlug('latent-space')!;
    expect(allowedFeedUrl(latent, new URL('https://www.latent.space/feed'))).toBe(true);
  });

  it('refuses a redirect to another host without requesting it', async () => {
    const f = vi.fn(async (url: string) => {
      if (url.startsWith('https://techblog.woowahan.com')) {
        return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
      }
      throw new Error(`요청하면 안 되는 주소: ${url}`);
    });
    vi.stubGlobal('fetch', f);
    await expect(fetchFeed(feed, { etag: null, lastModified: null }, signal())).rejects.toThrow('허용하지 않은 주소');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('sends the conditional headers and returns 304 as unchanged', async () => {
    const f = vi.fn(async (_url: string, init?: RequestInit) => {
      const h = init?.headers as Record<string, string>;
      expect(h['if-none-match']).toBe('"abc"');
      expect(h['if-modified-since']).toBe('Fri, 27 Nov 2026 00:00:00 GMT');
      return new Response(null, { status: 304 });
    });
    vi.stubGlobal('fetch', f);
    expect(
      await fetchFeed(feed, { etag: '"abc"', lastModified: 'Fri, 27 Nov 2026 00:00:00 GMT' }, signal()),
    ).toEqual({ status: 304 });
  });

  it('stops reading past the size cap and reports HTTP errors', async () => {
    vi.stubGlobal('fetch', async () => new Response('x', { status: 200, headers: { 'content-length': String(6 * 1024 * 1024) } }));
    await expect(fetchFeed(feed, { etag: null, lastModified: null }, signal())).rejects.toThrow('너무 큽니다');
    vi.stubGlobal('fetch', async () => new Response('nope', { status: 404 }));
    await expect(fetchFeed(feed, { etag: null, lastModified: null }, signal())).rejects.toThrow('HTTP 404');
  });

  it('follows a same-host redirect and decodes the body', async () => {
    const f = vi.fn(async (url: string) =>
      url.endsWith('/feed/')
        ? new Response(null, { status: 301, headers: { location: '/feed' } })
        : new Response('<rss/>', { status: 200, headers: { etag: '"e"', 'content-type': 'application/rss+xml' } }),
    );
    vi.stubGlobal('fetch', f);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // 리디렉션 뒤 받은 것이라 검증값은 저장하지 않는다(조건부 GET은 카탈로그 주소에만 싣는다)
    expect(await fetchFeed(feed, { etag: null, lastModified: null }, signal())).toEqual({
      status: 200,
      body: '<rss/>',
      finalUrl: 'https://techblog.woowahan.com/feed',
      etag: null,
      lastModified: null,
    });
    expect(f.mock.calls.map((c) => c[0])).toEqual([
      'https://techblog.woowahan.com/feed/',
      'https://techblog.woowahan.com/feed',
    ]);
  });
});

describe('SSRF guard for saved links', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.0.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:169.254.169.254',
    '::ffff:a9fe:a9fe',
    '::ffff:127.0.0.1',
    '64:ff9b::a9fe:a9fe',
    'not-an-ip',
  ])('blocks %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  // IPv6는 전역 유니캐스트만 연다 - IPv4를 담는 변환·터널 대역이 사설 IPv4로 가는 길이다
  it.each([
    '::169.254.169.254', // ::/96 호환
    '::ffff:0:a9fe:a9fe', // SIIT
    '64:ff9b:1::a9fe:a9fe', // 지역 NAT64
    '2001:0:4136:e378:8000:63bf:3fff:fdd2', // Teredo
    '2002:a9fe:a9fe::1', // 6to4
    '2001:db8::1',
    'fe80::1%eth0',
    '100::1',
  ])('blocks the IPv6 translation/tunnel/non-global address %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it.each(['1.1.1.1', '8.8.8.8', '13.124.0.1', '2606:4700:4700::1111', '2404:6800:4004::200e', '::ffff:8.8.8.8'])('allows %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(false);
  });

  it('reports blocked addresses without making a request', async () => {
    expect(await fetchTitle('http://169.254.169.254/latest/meta-data/')).toEqual({ blocked: true });
    expect(await fetchTitle('http://[::1]/')).toEqual({ blocked: true });
    expect(await fetchTitle('http://localhost/')).toEqual({ blocked: true });
    expect(await fetchTitle('ftp://example.com/')).toEqual({ blocked: true });
    expect(await fetchTitle('not a url')).toEqual({ blocked: true });
  });

  it('checks scheme, port, credentials and IP literals before any request', () => {
    expect(checkLinkUrl(new URL('https://example.com/a'))).toBeNull();
    expect(checkLinkUrl(new URL('ftp://example.com/'))).not.toBeNull();
    expect(checkLinkUrl(new URL('http://example.com:8080/'))).not.toBeNull();
    expect(checkLinkUrl(new URL('http://u:p@example.com/'))).not.toBeNull();
    expect(checkLinkUrl(new URL('http://169.254.169.254/latest/'))).not.toBeNull();
    expect(checkLinkUrl(new URL('http://[::1]/'))).not.toBeNull();
    expect(checkLinkUrl(new URL('http://localhost/'))).not.toBeNull();
  });
});

describe('input validation', () => {
  it('normalizes a link and refuses what is not http(s)', () => {
    expect(parseLinkUrl('  example.com/a  ')).toBe('https://example.com/a');
    expect(parseLinkUrl('http://example.com')).toBe('http://example.com/');
    expect(() => parseLinkUrl('')).toThrow('주소를 넣어주세요');
    expect(() => parseLinkUrl('javascript:alert(1)')).toThrow('http나 https');
    expect(() => parseLinkUrl('https://u:p@example.com')).toThrow('주소를 다시');
    expect(() => parseLinkUrl('localhost')).toThrow('주소를 다시');
    expect(() => parseLinkUrl(`https://a.com/${'x'.repeat(800)}`)).toThrow('700자');
  });

  it('accepts only known slugs', () => {
    const known = (s: string) => s === 'a' || s === 'b';
    expect(parseSlugList(['a', 'b', 'a'], known)).toEqual(['a', 'b']);
    expect(() => parseSlugList(['a', 'zzz'], known)).toThrow('잘못된 피드');
    expect(() => parseSlugList('a', known)).toThrow('잘못된 피드');
  });

  it('allows only browser push servers as endpoints', () => {
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isPushEndpoint('https://web.push.apple.com/QO')).toBe(true);
    expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    expect(isPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);
    expect(isPushEndpoint('http://fcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isPushEndpoint('https://evilpush.apple.com.attacker.com/')).toBe(false);
    expect(isPushEndpoint('https://169.254.169.254/')).toBe(false);
    expect(isPushEndpoint('https://fcm.googleapis.com:8443/x')).toBe(false);
  });

  it('checks the push keys', () => {
    const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
    expect(
      parsePushSubscription({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys }, ' 아이폰 '),
    ).toEqual({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', ...keys, label: '아이폰' });
    expect(() => parsePushSubscription({ endpoint: 'https://evil.com/x', keys })).toThrow('지원하지 않는');
    expect(() =>
      parsePushSubscription({ endpoint: 'https://fcm.googleapis.com/x', keys: { ...keys, auth: 'short' } }),
    ).toThrow('잘못된 구독');
  });

  it('checks the notify pref ranges like the CHECK constraints', () => {
    expect(parseNotifyPref('daily', { enabled: true, atMin: 480, days: 62 })).toEqual({ enabled: true, atMin: 480, days: 62 });
    expect(parseNotifyPref('event', { enabled: false, atMin: 9999, days: 0 })).toEqual({ enabled: false, atMin: null, days: null });
    expect(() => parseNotifyPref('daily', { enabled: true, atMin: 1440, days: 62 })).toThrow('잘못된 시각');
    expect(() => parseNotifyPref('daily', { enabled: true, atMin: 60, days: 0 })).toThrow('요일');
    expect(() => parseNotifyPref('daily', { enabled: 'yes', atMin: 60, days: 1 })).toThrow('잘못된 알림');
  });
});
