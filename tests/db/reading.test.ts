import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { unwrap } from '@/lib/result';
import { READING, pathsOf } from '@/lib/areas';
import { bundleSlugs } from '@/lib/reading/catalog';
import {
  countSubscriptions,
  getReadingList,
  getReadingStatus,
  getSavedList,
  getSubscriptions,
} from '@/lib/reading/read';
import { forceFeeds, refreshFeeds, staleFeeds } from '@/lib/reading/fetch';
import { readingSummary } from '@/lib/hub';
import { describeDb, insert, one, q } from './helpers';

/**
 * 읽을거리. 세션·재검증·링크 제목 가져오기만 흉내 내고 결과는 DB를 직접 읽어 본다.
 * 피드는 바깥에 나가지 않는다 - 전역 fetch를 흉내 낸다.
 */

const m = vi.hoisted(() => ({
  currentUser: vi.fn(async (): Promise<string | null> => '111'),
  revalidatePath: vi.fn(),
  fetchTitle: vi.fn(
    async (url: string): Promise<{ blocked: true } | { blocked: false; title: string | null }> => ({
      blocked: false,
      title: url ? '가져온 제목' : null,
    }),
  ),
}));

vi.mock('@/auth', () => ({ currentUser: m.currentUser, signOut: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath }));
vi.mock('@/lib/reading/link', () => ({ fetchTitle: m.fetchTitle }));

const A = await import('@/lib/actions');

beforeEach(() => {
  m.currentUser.mockImplementation(async () => '111');
  m.fetchTitle.mockImplementation(async () => ({ blocked: false, title: '가져온 제목' }));
  m.revalidatePath.mockClear();
  m.fetchTitle.mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const as = (who: string) => m.currentUser.mockImplementation(async () => who);

function rss(items: { title: string; link: string; date?: string; guid?: string }[]): string {
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>${items
    .map(
      (i) =>
        `<item><title>${i.title}</title><link>${i.link}</link>${i.guid ? `<guid isPermaLink="false">${i.guid}</guid>` : ''}${
          i.date ? `<pubDate>${i.date}</pubDate>` : ''
        }</item>`,
    )
    .join('')}</channel></rss>`;
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toUTCString();

/** 피드 줄과 글을 직접 깐다. 글 시각은 지금으로부터 몇 시간 전 */
async function seedFeed(slug: string, items: { title: string; hoursAgo: number }[] = []): Promise<number> {
  await q(`INSERT IGNORE INTO feed (book_id, slug, fetched_at) VALUES (1, ?, UTC_TIMESTAMP())`, [slug]);
  const feedId = Number((await one<{ id: number }>(`SELECT id FROM feed WHERE slug = ?`, [slug])).id);
  for (const [n, it] of items.entries()) {
    await insert(
      `INSERT INTO feed_item (feed_id, guid_hash, title, url, sort_at, first_seen_at)
       VALUES (?, SHA2(?, 256), ?, ?, UTC_TIMESTAMP() - INTERVAL ? SECOND, UTC_TIMESTAMP() - INTERVAL ? SECOND)`,
      [
        feedId,
        `${slug}-${n}-${it.title}`,
        it.title,
        `https://${slug}.example.test/${n}`,
        Math.round(it.hoursAgo * 3600),
        Math.round(it.hoursAgo * 3600),
      ],
    );
  }
  return feedId;
}

async function itemId(title: string): Promise<number> {
  return Number((await one<{ id: number }>(`SELECT id FROM feed_item WHERE title = ?`, [title])).id);
}

const subsOf = async (who: string) =>
  (
    await q<{ slug: string }>(
      `SELECT f.slug FROM feed_sub s JOIN feed f ON f.id = s.feed_id WHERE s.kakao_id = ? ORDER BY f.slug`,
      [who],
    )
  ).map((r) => r.slug);

// ── 구독 ────────────────────────────────────────────────────

describeDb('subscriptions', () => {
  it('subscribes and unsubscribes per person and returns the full list in catalog order', async () => {
    expect(unwrap(await A.subscribeFeed('kakao'))).toEqual({ subscribed: ['kakao'] });
    expect(unwrap(await A.subscribeFeed('toss'))).toEqual({ subscribed: ['toss', 'kakao'] });
    // 두 번 눌러도 한 줄
    unwrap(await A.subscribeFeed('toss'));
    expect(await subsOf('111')).toEqual(['kakao', 'toss']);
    as('222');
    unwrap(await A.subscribeFeed('pxd'));
    expect(await subsOf('222')).toEqual(['pxd']);
    as('111');
    expect(unwrap(await A.unsubscribeFeed('kakao'))).toEqual({ subscribed: ['toss'] });
    expect(await subsOf('222')).toEqual(['pxd']);
  });

  it('refuses a slug outside the catalog and the link pseudo feed', async () => {
    expect(await A.subscribeFeed('evil')).toEqual({ ok: false, error: '잘못된 피드입니다' });
    expect(await A.subscribeFeed('link')).toEqual({ ok: false, error: '잘못된 피드입니다' });
    expect(await A.saveSubscriptions(['toss', 'nope'])).toEqual({ ok: false, error: '잘못된 피드입니다' });
    expect(await subsOf('111')).toEqual([]);
  });

  it('replaces the whole set for the queued settings save', async () => {
    unwrap(await A.saveSubscriptions(['toss', 'kakao', 'pxd']));
    expect(unwrap(await A.saveSubscriptions(['pxd', 'geeknews']))).toEqual({ subscribed: ['pxd', 'geeknews'] });
    expect(await subsOf('111')).toEqual(['geeknews', 'pxd']);
    expect(unwrap(await A.saveSubscriptions([]))).toEqual({ subscribed: [] });
  });

  it('adds a bundle on top of what is already picked', async () => {
    unwrap(await A.subscribeFeed('infoq'));
    const { subscribed } = unwrap(await A.applyBundle('design'));
    expect(new Set(subscribed)).toEqual(new Set(['infoq', ...bundleSlugs('design')]));
    expect(await A.applyBundle('everything')).toEqual({ ok: false, error: '잘못된 묶음입니다' });
  });

  it('revalidates the reading tabs, its settings and the hub', async () => {
    unwrap(await A.subscribeFeed('toss'));
    const paths = m.revalidatePath.mock.calls.map((c) => c[0]);
    for (const p of [...pathsOf(READING), '/reading/settings', '/']) expect(paths).toContain(p);
  });

  it('needs a signed-in allowed user', async () => {
    m.currentUser.mockImplementation(async () => null);
    await expect(A.subscribeFeed('toss')).rejects.toThrow('로그인이 필요합니다');
    await expect(A.saveLink('example.com')).rejects.toThrow('로그인이 필요합니다');
  });

  it('lists the catalog with my subscriptions and failing feeds', async () => {
    unwrap(await A.subscribeFeed('toss'));
    unwrap(await A.subscribeFeed('kakao'));
    // 한 번 실패는 일시적일 수 있다 - 두 번째부터 '가져오지 못함'
    await q(`UPDATE feed SET fetch_error = 'HTTP 500', fail_count = 1 WHERE slug = 'toss'`);
    expect((await getSubscriptions('111')).find((r) => r.slug === 'toss')!.failing).toBe(false);
    await q(`UPDATE feed SET fail_count = 2 WHERE slug = 'toss'`);
    const rows = await getSubscriptions('111');
    expect(rows.find((r) => r.slug === 'toss')).toMatchObject({
      subscribed: true,
      failing: true,
      name: '토스 테크',
      rate: '월 8건',
    });
    expect(rows.find((r) => r.slug === 'kakao')).toMatchObject({ subscribed: true, failing: false });
    expect(rows.find((r) => r.slug === 'pxd')).toMatchObject({ subscribed: false, failing: false });
    unwrap(await A.unsubscribeFeed('kakao'));
    expect(await countSubscriptions('111')).toBe(1);
    expect(await countSubscriptions('222')).toBe(0);
  });
});

// ── 가져오기 ────────────────────────────────────────────────

describeDb('fetching feeds', () => {
  it('stores new items once, keeps validators, and dedupes on the next fetch', async () => {
    unwrap(await A.subscribeFeed('kakao'));
    expect(await staleFeeds('111')).toEqual(['kakao']);
    const body = rss([
      { title: '첫 글', link: 'https://tech.kakao.com/p/1', date: hoursAgo(2), guid: 'k1' },
      { title: '둘째 글', link: 'https://tech.kakao.com/p/2', date: hoursAgo(5), guid: 'k2' },
    ]);
    const f = vi.fn(async () => new Response(body, { status: 200, headers: { etag: '"v1"' } }));
    vi.stubGlobal('fetch', f);
    await refreshFeeds(['kakao']);
    expect(f).toHaveBeenCalledTimes(1);
    expect(await q(`SELECT title FROM feed_item ORDER BY sort_at DESC`)).toEqual([{ title: '첫 글' }, { title: '둘째 글' }]);
    expect((await getReadingList('111')).map((i) => [i.title, i.dated])).toEqual([
      ['첫 글', true],
      ['둘째 글', true],
    ]);
    expect(
      await one(`SELECT etag, fetch_error, fail_count, fetched_at IS NOT NULL AS done, lease_until FROM feed WHERE slug = 'kakao'`),
    ).toEqual({ etag: '"v1"', fetch_error: null, fail_count: 0, done: 1, lease_until: null });
    expect(await staleFeeds('111')).toEqual([]);

    // 3시간이 지나 다시 가져온다. 같은 글은 다시 들어가지 않는다
    await q(`UPDATE feed SET fetched_at = UTC_TIMESTAMP() - INTERVAL 181 MINUTE`);
    expect(await staleFeeds('111')).toEqual(['kakao']);
    await refreshFeeds(['kakao']);
    expect(Number((await one(`SELECT COUNT(*) AS n FROM feed_item`)).n)).toBe(2);
  });

  it('treats 304 as unchanged and sends the stored validators', async () => {
    const feedId = await seedFeed('kakao');
    await q(`UPDATE feed SET etag = '"v1"', fetched_at = NULL WHERE id = ?`, [feedId]);
    const f = vi.fn(async (_u: string, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>)['if-none-match']).toBe('"v1"');
      return new Response(null, { status: 304 });
    });
    vi.stubGlobal('fetch', f);
    await refreshFeeds(['kakao']);
    expect(await one(`SELECT etag, fetched_at IS NOT NULL AS done FROM feed WHERE id = ?`, [feedId])).toEqual({
      etag: '"v1"',
      done: 1,
    });
  });

  it('records a failure outside the transaction, backs off, and clears on success', async () => {
    unwrap(await A.subscribeFeed('kakao'));
    vi.stubGlobal('fetch', async () => new Response('down', { status: 503 }));
    await refreshFeeds(['kakao']);
    expect(await one(`SELECT fetch_error, fail_count, fetched_at IS NOT NULL AS done FROM feed WHERE slug = 'kakao'`)).toEqual({
      fetch_error: 'HTTP 503',
      fail_count: 1,
      done: 1,
    });
    // 한 번 실패하면 6시간을 기다린다
    await q(`UPDATE feed SET fetched_at = UTC_TIMESTAMP() - INTERVAL 200 MINUTE WHERE slug = 'kakao'`);
    expect(await staleFeeds('111')).toEqual([]);
    await q(`UPDATE feed SET fetched_at = UTC_TIMESTAMP() - INTERVAL 361 MINUTE WHERE slug = 'kakao'`);
    expect(await staleFeeds('111')).toEqual(['kakao']);

    vi.stubGlobal('fetch', async () => new Response('<rss version="2.0"><channel><title>t</title></channel></rss>'));
    await refreshFeeds(['kakao']);
    expect(await one(`SELECT fetch_error, fail_count FROM feed WHERE slug = 'kakao'`)).toEqual({
      fetch_error: null,
      fail_count: 0,
    });
  });

  it('backs off a blocked feed (403, 429) straight to 24 hours and says so in the log', async () => {
    unwrap(await A.subscribeFeed('kakao'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', async () => new Response('denied', { status: 403 }));
    await refreshFeeds(['kakao']);
    expect(await one(`SELECT fetch_error, fail_count FROM feed WHERE slug = 'kakao'`)).toEqual({
      fetch_error: 'HTTP 403',
      fail_count: 3,
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('kakao 막힘(HTTP 403)'));
    await q(`UPDATE feed SET fetched_at = UTC_TIMESTAMP() - INTERVAL 1430 MINUTE WHERE slug = 'kakao'`);
    expect(await staleFeeds('111')).toEqual([]);
    await q(`UPDATE feed SET fetched_at = UTC_TIMESTAMP() - INTERVAL 1441 MINUTE WHERE slug = 'kakao'`);
    expect(await staleFeeds('111')).toEqual(['kakao']);
    // 다시 막혀도 상한(10)을 넘지 않고 간격은 24시간 그대로
    vi.stubGlobal('fetch', async () => new Response('slow down', { status: 429 }));
    await refreshFeeds(['kakao']);
    expect(await one(`SELECT fetch_error, fail_count FROM feed WHERE slug = 'kakao'`)).toEqual({
      fetch_error: 'HTTP 429',
      fail_count: 4,
    });
  });

  it('fetches feeds on the same host one at a time', async () => {
    // 당근·무신사·에어비앤비는 전부 medium.com이다
    let inFlight = 0;
    let maxMedium = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      const medium = new URL(url).hostname === 'medium.com';
      if (medium) maxMedium = Math.max(maxMedium, ++inFlight);
      await new Promise((r) => setTimeout(r, 20));
      if (medium) inFlight--;
      return new Response('<rss version="2.0"><channel><title>t</title></channel></rss>');
    });
    const out = await refreshFeeds(['daangn', 'musinsa', 'airbnb-engineering', 'toss', 'kakao']);
    expect(out).toEqual({ fetched: 5, failed: 0 });
    expect(maxMedium).toBe(1);
  });

  it('marks items without a publish time as undated', async () => {
    unwrap(await A.subscribeFeed('yozm'));
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          rss([
            { title: '날짜 없는 글', link: 'https://yozm.wishket.com/magazine/1' },
            { title: '날짜 있는 글', link: 'https://yozm.wishket.com/magazine/2', date: hoursAgo(3) },
          ]),
        ),
    );
    await refreshFeeds(['yozm']);
    expect((await getReadingList('111')).map((i) => [i.title, i.dated])).toEqual([
      ['날짜 없는 글', false],
      ['날짜 있는 글', true],
    ]);
  });

  it('marks a non-feed body as a format error', async () => {
    unwrap(await A.subscribeFeed('kakao'));
    vi.stubGlobal('fetch', async () => new Response('<html><body>login</body></html>'));
    await refreshFeeds(['kakao']);
    expect((await one(`SELECT fetch_error FROM feed WHERE slug = 'kakao'`)).fetch_error).toBe('피드 형식이 아닙니다');
  });

  it('skips a feed someone else is already fetching (lease)', async () => {
    unwrap(await A.subscribeFeed('kakao'));
    await q(`UPDATE feed SET lease_until = UTC_TIMESTAMP() + INTERVAL 30 SECOND WHERE slug = 'kakao'`);
    expect(await staleFeeds('111')).toEqual([]);
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    await refreshFeeds(['kakao']);
    expect(f).not.toHaveBeenCalled();
  });

  it('prunes items past 60 days but keeps ones someone saved, and never re-adds old items', async () => {
    const feedId = await seedFeed('kakao', [
      { title: '오래된 글', hoursAgo: 24 * 61 },
      { title: '오래됐지만 보관', hoursAgo: 24 * 62 },
      { title: '오래됐고 보관 해제', hoursAgo: 24 * 63 },
      { title: '최근 글', hoursAgo: 1 },
    ]);
    await q(`UPDATE feed SET fetched_at = NULL WHERE id = ?`, [feedId]);
    as('222');
    unwrap(await A.saveReading(await itemId('오래됐지만 보관')));
    unwrap(await A.saveReading(await itemId('오래됐고 보관 해제')));
    unwrap(await A.unsaveReading(await itemId('오래됐고 보관 해제')));
    vi.stubGlobal(
      'fetch',
      async () => new Response(rss([{ title: '옛날 글', link: 'https://tech.kakao.com/old', date: 'Mon, 01 Jun 2026 00:00:00 +0000' }])),
    );
    await refreshFeeds(['kakao']);
    expect((await q<{ title: string }>(`SELECT title FROM feed_item ORDER BY title`)).map((r) => r.title)).toEqual([
      '오래됐지만 보관',
      '최근 글',
    ]);
    // 해제된 보관 줄은 글과 같이 지워졌다
    expect(Number((await one(`SELECT COUNT(*) AS n FROM feed_save`)).n)).toBe(1);
  });

  it('resolves relative item links against the final URL after a redirect and stores no validators', async () => {
    unwrap(await A.subscribeFeed('kakao'));
    vi.stubGlobal('fetch', async (url: string) =>
      url === 'https://tech.kakao.com/feed'
        ? new Response(null, { status: 302, headers: { location: '/blog/feed' } })
        : new Response(rss([{ title: '상대 링크', link: 'p/1', date: hoursAgo(1) }]), { headers: { etag: '"x"' } }),
    );
    await refreshFeeds(['kakao']);
    expect(await one(`SELECT url FROM feed_item`)).toEqual({ url: 'https://tech.kakao.com/blog/p/1' });
    expect(await one(`SELECT etag FROM feed WHERE slug = 'kakao'`)).toEqual({ etag: null });
  });

  it('stops at the overall deadline without counting it as the feed’s failure', async () => {
    unwrap(await A.subscribeFeed('kakao'));
    vi.stubGlobal(
      'fetch',
      (_u: string, init?: RequestInit) =>
        new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))),
    );
    await refreshFeeds(['kakao'], 50);
    expect(await one(`SELECT fetch_error, fail_count, lease_until FROM feed WHERE slug = 'kakao'`)).toEqual({
      fetch_error: null,
      fail_count: 0,
      lease_until: null,
    });
  });
});

// ── 목록·보관 ───────────────────────────────────────────────

describeDb('reading list and saved', () => {
  it('lists only my subscriptions, newest first, within 7 days, with my saved flag', async () => {
    await seedFeed('toss', [
      { title: '토스 새 글', hoursAgo: 1 },
      { title: '토스 여드레 전', hoursAgo: 24 * 8 },
    ]);
    await seedFeed('pxd', [{ title: 'pxd 글', hoursAgo: 3 }]);
    unwrap(await A.subscribeFeed('toss'));
    as('222');
    unwrap(await A.subscribeFeed('pxd'));
    unwrap(await A.subscribeFeed('toss'));
    unwrap(await A.saveReading(await itemId('토스 새 글')));

    const mine = await getReadingList('111');
    expect(mine.map((i) => [i.title, i.source, i.feed, i.saved])).toEqual([['토스 새 글', '토스 테크', 'toss', false]]);
    expect(mine[0].at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    const hers = await getReadingList('222');
    expect(hers.map((i) => [i.title, i.saved])).toEqual([
      ['토스 새 글', true],
      ['pxd 글', false],
    ]);
  });

  it('saves, unsaves and restores to the same place; re-saving after unsave moves to the top', async () => {
    await seedFeed('toss', [
      { title: '가', hoursAgo: 1 },
      { title: '나', hoursAgo: 2 },
    ]);
    const a = await itemId('가');
    const b = await itemId('나');
    unwrap(await A.saveReading(a));
    await q(`UPDATE feed_save SET saved_at = UTC_TIMESTAMP() - INTERVAL 1 HOUR WHERE item_id = ?`, [a]);
    unwrap(await A.saveReading(b));
    expect((await getSavedList('111')).map((i) => i.title)).toEqual(['나', '가']);

    // 이미 보관이면 시각을 바꾸지 않는다
    unwrap(await A.saveReading(a));
    expect((await getSavedList('111')).map((i) => i.title)).toEqual(['나', '가']);

    unwrap(await A.unsaveReading(a));
    expect((await getSavedList('111')).map((i) => i.title)).toEqual(['나']);
    unwrap(await A.restoreReading(a));
    expect((await getSavedList('111')).map((i) => i.title)).toEqual(['나', '가']);

    await q(`UPDATE feed_save SET saved_at = UTC_TIMESTAMP() - INTERVAL 30 MINUTE WHERE item_id = ?`, [b]);
    unwrap(await A.unsaveReading(a));
    unwrap(await A.saveReading(a));
    expect((await getSavedList('111')).map((i) => i.title)).toEqual(['가', '나']);
    // 남의 보관에는 아무 일도 없다
    expect(await getSavedList('222')).toEqual([]);
  });

  it('refuses to save an item that is gone', async () => {
    expect(await A.saveReading(999_999)).toEqual({ ok: false, error: '글이 지워졌습니다. 새로고침해 주세요' });
    expect(await A.saveReading(-1)).toEqual({ ok: false, error: '잘못된 글입니다' });
  });
});

describeDb('the shared visibility cap', () => {
  it('shows at most 3 items per feed per KST day, newest first, and the hub and the digest count the same', async () => {
    // 블로터: 오늘 6건, 사흘 전 5건. 토스: 오늘 1건. 고정 시각(KST 정오)으로 센다
    const noonKst = new Date(Date.now());
    noonKst.setUTCHours(3, 0, 0, 0);
    const hoursBefore = (h: number) => (Date.now() - noonKst.getTime()) / 3600_000 + h;
    await seedFeed(
      'bloter',
      [
        ...[0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((h, i) => ({ title: `블로터 오늘 ${i}`, hoursAgo: hoursBefore(h) })),
        ...[72.1, 72.2, 72.3, 72.4, 72.5].map((h, i) => ({ title: `블로터 사흘 전 ${i}`, hoursAgo: hoursBefore(h) })),
      ],
    );
    await seedFeed('toss', [{ title: '토스 오늘', hoursAgo: hoursBefore(1) }]);
    unwrap(await A.subscribeFeed('bloter'));
    unwrap(await A.subscribeFeed('toss'));

    const list = await getReadingList('111', undefined, noonKst);
    expect(list.map((i) => i.title)).toEqual([
      '블로터 오늘 0',
      '블로터 오늘 1',
      '블로터 오늘 2',
      '토스 오늘',
      '블로터 사흘 전 0',
      '블로터 사흘 전 1',
      '블로터 사흘 전 2',
    ]);
    expect(await readingSummary({ viewer: '111', now: noonKst })).toMatchObject({ headline: '오늘 4건' });
    const { buildDigest } = await import('@/lib/reading/digest');
    // 지난 알림이 없으면 24시간 - 오늘 것만, 상한을 건 뒤의 수
    expect(await buildDigest('111', noonKst)).toEqual({
      title: '새 글 4개',
      body: '블로터 · 토스 테크',
      url: '/reading',
    });
  });

  it('resets the per-feed cap at KST midnight (15:00 UTC), not at UTC midnight', async () => {
    // 화면이 하던 상한을 서버로 옮기며 따라온 경계. KST 정오 기준 12시간 전이 KST 자정이다
    const noonKst = new Date(Date.now());
    noonKst.setUTCHours(3, 0, 0, 0);
    const hoursBefore = (h: number) => (Date.now() - noonKst.getTime()) / 3600_000 + h;
    await seedFeed('bloter', [
      // 자정 직후(오늘) 4건 - 11.99h, 11.98h, ... 전
      ...[1, 2, 3, 4].map((n) => ({ title: `자정 뒤 ${n}`, hoursAgo: hoursBefore(12 - n / 100) })),
      // 자정 직전(어제) 4건
      ...[1, 2, 3, 4].map((n) => ({ title: `자정 앞 ${n}`, hoursAgo: hoursBefore(12 + n / 100) })),
    ]);
    unwrap(await A.subscribeFeed('bloter'));

    expect((await getReadingList('111', undefined, noonKst)).map((i) => i.title)).toEqual([
      '자정 뒤 4',
      '자정 뒤 3',
      '자정 뒤 2',
      '자정 앞 1',
      '자정 앞 2',
      '자정 앞 3',
    ]);
  });

  it('keeps at most 120 rows for the list', async () => {
    const slugs = ['bloter', 'aitimes', 'zdnet-korea', 'geeknews', 'techcrunch', 'etnews-sw', 'the-verge'];
    for (const slug of slugs) {
      const items = Array.from({ length: 7 }, (_, day) =>
        [0.1, 0.2, 0.3].map((h) => ({ title: `${slug}-${day}-${h}`, hoursAgo: day * 24 + h })),
      ).flat();
      await seedFeed(slug, items);
      unwrap(await A.subscribeFeed(slug));
    }
    expect((await getReadingList('111')).length).toBe(120);
  });
});

describeDb('sync line and refresh now', () => {
  it('reports the latest successful fetch among my feeds and how many keep failing', async () => {
    unwrap(await A.subscribeFeed('toss'));
    unwrap(await A.subscribeFeed('kakao'));
    expect(await getReadingStatus('111')).toEqual({ fetchedAt: null, failing: 0 });
    await q(`UPDATE feed SET fetched_at = '2026-11-28 01:00:00' WHERE slug = 'toss'`);
    await q(`UPDATE feed SET fetched_at = '2026-11-28 02:00:00', fetch_error = 'HTTP 500', fail_count = 3 WHERE slug = 'kakao'`);
    expect(await getReadingStatus('111')).toEqual({ fetchedAt: '2026-11-28 01:00:00', failing: 1 });
    expect(await getReadingStatus('222')).toEqual({ fetchedAt: null, failing: 0 });
  });

  it('fetches my feeds regardless of the 3 hours but not one fetched in the last 10 minutes', async () => {
    unwrap(await A.subscribeFeed('toss'));
    unwrap(await A.subscribeFeed('kakao'));
    await q(`UPDATE feed SET fetched_at = UTC_TIMESTAMP() - INTERVAL 11 MINUTE WHERE slug = 'toss'`);
    await q(`UPDATE feed SET fetched_at = UTC_TIMESTAMP() - INTERVAL 9 MINUTE WHERE slug = 'kakao'`);
    expect(await staleFeeds('111')).toEqual([]);
    expect(await forceFeeds('111')).toEqual(['toss']);
    const f = vi.fn(async () => new Response('<rss version="2.0"><channel><title>t</title></channel></rss>'));
    vi.stubGlobal('fetch', f);
    expect(unwrap(await A.refreshReadingNow())).toEqual({ fetched: 1, failed: 0 });
    expect(f).toHaveBeenCalledTimes(1);
    // 바로 다시 누르면 아무것도 가져오지 않는다
    expect(unwrap(await A.refreshReadingNow())).toEqual({ fetched: 0, failed: 0 });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('leaves a failing feed alone until its back-off is over, even on refresh now', async () => {
    unwrap(await A.subscribeFeed('toss'));
    unwrap(await A.subscribeFeed('kakao'));
    await q(`UPDATE feed SET fetched_at = UTC_TIMESTAMP() - INTERVAL 1 HOUR WHERE slug = 'toss'`);
    // 한 번 실패 = 6시간, 막힘 = 24시간
    await q(`UPDATE feed SET fetched_at = UTC_TIMESTAMP() - INTERVAL 5 HOUR, fetch_error = 'HTTP 500', fail_count = 1 WHERE slug = 'kakao'`);
    expect(await forceFeeds('111')).toEqual(['toss']);
    await q(`UPDATE feed SET fetched_at = UTC_TIMESTAMP() - INTERVAL 7 HOUR WHERE slug = 'kakao'`);
    expect((await forceFeeds('111')).sort()).toEqual(['kakao', 'toss']);
    await q(`UPDATE feed SET fail_count = 3, fetch_error = 'HTTP 403' WHERE slug = 'kakao'`);
    expect(await forceFeeds('111')).toEqual(['toss']);
  });

  it('counts a failed feed', async () => {
    unwrap(await A.subscribeFeed('toss'));
    vi.stubGlobal('fetch', async () => new Response('x', { status: 500 }));
    expect(unwrap(await A.refreshReadingNow())).toEqual({ fetched: 0, failed: 1 });
  });
});

// ── 링크 저장 ───────────────────────────────────────────────

describeDb('saving a link', () => {
  it('fetches the title outside the transaction and puts the link in saved', async () => {
    const out = unwrap(await A.saveLink('example.com/post?utm_source=x'));
    expect(m.fetchTitle).toHaveBeenCalledWith('https://example.com/post?utm_source=x');
    expect(out).toMatchObject({ title: '가져온 제목', already: false });
    const saved = await getSavedList('111');
    expect(saved.map((i) => [i.title, i.source, i.feed, i.url])).toEqual([
      ['가져온 제목', 'example.com', 'link', 'https://example.com/post?utm_source=x'],
    ]);
    // 링크 글은 게시 시각이 없다 - 화면은 상대 시각을 빼고 출처만 쓴다
    expect(saved[0].dated).toBe(false);
    // 링크 글은 요약 목록(구독)에 섞이지 않는다
    expect(await getReadingList('111')).toEqual([]);
  });

  it('saves with the address as title when the title fetch fails, and fixes it later', async () => {
    m.fetchTitle.mockImplementation(async () => ({ blocked: false, title: null }));
    const first = unwrap(await A.saveLink('https://example.com/a'));
    expect(first.title).toBe('https://example.com/a');
    // 같은 주소(조각만 다름)를 상대가 저장하면 같은 글을 각자 보관하고, 이번에 받은 제목으로 고친다
    as('222');
    m.fetchTitle.mockImplementation(async () => ({ blocked: false, title: '진짜 제목' }));
    const second = unwrap(await A.saveLink('https://example.com/a#x'));
    expect(second).toMatchObject({ id: first.id, title: '진짜 제목', already: false });
    expect(Number((await one(`SELECT COUNT(*) AS n FROM feed_item`)).n)).toBe(1);
    as('111');
    expect(unwrap(await A.saveLink('https://example.com/a')).already).toBe(true);
    expect((await getSavedList('111')).map((i) => i.title)).toEqual(['진짜 제목']);
  });

  it('saves nothing when the address is blocked by the SSRF guard', async () => {
    m.fetchTitle.mockImplementation(async () => ({ blocked: true }));
    expect(await A.saveLink('http://169.254.169.254/latest/meta-data/')).toEqual({
      ok: false,
      error: '이 주소는 저장할 수 없습니다',
    });
    expect(Number((await one(`SELECT COUNT(*) AS n FROM feed_item`)).n)).toBe(0);
    expect(Number((await one(`SELECT COUNT(*) AS n FROM feed_save`)).n)).toBe(0);
  });

  it('prunes unsaved link items past 60 days when a link is saved, keeping ones still saved', async () => {
    m.fetchTitle.mockImplementation(async () => ({ blocked: false, title: null }));
    const old = unwrap(await A.saveLink('https://example.com/old'));
    const kept = unwrap(await A.saveLink('https://example.com/kept'));
    await q(`UPDATE feed_item SET sort_at = UTC_TIMESTAMP() - INTERVAL 61 DAY`);
    unwrap(await A.unsaveReading(old.id));
    unwrap(await A.saveLink('https://example.com/new'));
    expect((await q<{ url: string }>(`SELECT url FROM feed_item ORDER BY url`)).map((r) => r.url)).toEqual([
      'https://example.com/kept',
      'https://example.com/new',
    ]);
    expect(kept.id).toBeGreaterThan(0);
  });

  it('refuses addresses that are not http(s) without fetching', async () => {
    expect(await A.saveLink('javascript:alert(1)')).toEqual({ ok: false, error: 'http나 https 주소만 저장합니다' });
    expect(await A.saveLink('')).toEqual({ ok: false, error: '주소를 넣어주세요' });
    expect(m.fetchTitle).not.toHaveBeenCalled();
  });
});

// ── 허브 ────────────────────────────────────────────────────

describeDb('hub card', () => {
  it('asks to pick feeds when I have none, and still opens the reading area', async () => {
    await seedFeed('toss', [{ title: '글', hoursAgo: 1 }]);
    expect(await readingSummary({ viewer: '111' })).toEqual({
      headline: '구독할 곳을 고르세요',
      tone: 'muted',
      lines: [],
      href: '/reading',
    });
  });

  it('says nothing has been fetched yet when my feeds have no item in 7 days', async () => {
    await seedFeed('toss', [{ title: '여드레 전', hoursAgo: 24 * 8 }]);
    unwrap(await A.subscribeFeed('toss'));
    expect(await readingSummary({ viewer: '111' })).toEqual({
      headline: '아직 가져온 글이 없습니다',
      tone: 'muted',
      lines: [],
      href: '/reading',
    });
  });

  it('counts today (KST) for my subscriptions and shows up to two newest titles', async () => {
    await seedFeed('toss', [
      { title: '방금 올라온 아주 긴 제목이 서른 글자를 훌쩍 넘어가는 경우입니다', hoursAgo: 0 },
      { title: '사흘 전', hoursAgo: 72 },
      { title: '나흘 전', hoursAgo: 96 },
    ]);
    unwrap(await A.subscribeFeed('toss'));
    const card = await readingSummary({ viewer: '111' });
    expect(card).toMatchObject({ headline: '오늘 1건', tone: 'ok', href: '/reading' });
    expect(card.lines).toHaveLength(2);
    expect([...card.lines[0]].length).toBeLessThanOrEqual(30);
    expect(card.lines[1]).toBe('사흘 전');
  });

  it('says no new items today with the latest title', async () => {
    await seedFeed('toss', [{ title: '사흘 전', hoursAgo: 72 }]);
    unwrap(await A.subscribeFeed('toss'));
    expect(await readingSummary({ viewer: '111' })).toEqual({
      headline: '오늘은 새 글이 없습니다',
      tone: 'muted',
      lines: ['최근 글 · 사흘 전'],
      href: '/reading',
    });
  });
});
