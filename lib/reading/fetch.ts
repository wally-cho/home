import 'server-only';
import { parseFeed } from 'feedsmith';
import { db, transaction, BOOK_ID, type Db } from '../db';
import { allowedHostsOf, feedBySlug, type CatalogFeed } from './catalog';
import {
  canonicalUrl,
  decodeBytes,
  httpUrl,
  parseFeedDate,
  plainText,
  sha256,
  utcString,
} from './text';
import { ensureFeedId, recordFeedError, storeFeedResult, KEEP_DAYS, type NewFeedItem } from './writes';

/**
 * 피드 가져오기. **배치가 아니다** - 두 곳에서만 돈다.
 *
 *   1. 화면을 열 때 내 구독 중 때가 된 것(일정의 Suspense 방식, app/reading/page.tsx)
 *   2. 1분 틱이 알림을 보낼 사람의 구독을, 보내기 직전에(lib/notify/tick.ts)
 *
 * 바깥 요청은 **카탈로그의 피드 주소와 그 호스트로만** 간다. 리디렉션은 직접 받아 매 홉마다 https와
 * 허용 호스트를 다시 본다(lib/caldav.ts의 `absolute()`와 같은 생각). 사용자가 고른 주소는 여기로 오지
 * 않는다 - 링크 저장은 lib/reading/link.ts의 IP 차단 경로다.
 *
 * DB 경계: 임대 잡기(한 문장) → 받기(커넥션 없음) → 피드마다 짧은 트랜잭션. 트랜잭션 안에서 fetch하지
 * 않는다. 실패는 롤백 뒤 트랜잭션 밖에서 적는다.
 */

/**
 * 이 시간이 지난 피드만 다시 가져온다. 실패하면 두 배씩(6·12·24시간). 403·429(막혔다는 신호)는 바로
 * 24시간으로 간다 - 막은 곳을 6시간마다 두드리면 일시 차단이 오래 가는 차단이 된다
 */
export const STALE_MIN = 180;
export const PER_FEED_MS = 8_000;
export const TOTAL_MS = 12_000;
export const CONCURRENCY = 4;
export const MAX_BYTES = 5 * 1024 * 1024;
/** 피드당 한 번에 넣는 글. 전 기간을 한 번에 주는 피드(1,430건)가 있다 */
export const ITEMS_PER_FETCH = 30;
const MAX_REDIRECTS = 3;
const USER_AGENT = 'Mozilla/5.0 (compatible; home-reader/1.0)';

/** 내 구독 중 가져올 때가 된 slug(카탈로그에 있는 것만). 아무것도 가져오지 않는다 */
export async function staleFeeds(viewer: string, d: Db = db): Promise<string[]> {
  const rows = await d.query<{ slug: string }>(
    `SELECT f.slug FROM feed_sub s JOIN feed f ON f.id = s.feed_id
      WHERE s.book_id = ? AND s.kakao_id = ?
        AND (f.fetched_at IS NULL
             OR TIMESTAMPDIFF(MINUTE, f.fetched_at, CURRENT_TIMESTAMP) >= (${STALE_MIN} << LEAST(f.fail_count, 3)))
        AND (f.lease_until IS NULL OR f.lease_until < CURRENT_TIMESTAMP)`,
    [BOOK_ID, viewer],
  );
  return rows.map((r) => r.slug).filter((s) => feedBySlug(s));
}

/** 상대가 우리를 막았다는 응답. 바로 가장 긴 간격으로 물러난다 */
const BLOCKED_STATUS = new Set([403, 429]);

class FetchFail extends Error {
  constructor(
    message: string,
    readonly blocked = false,
  ) {
    super(message);
  }
}

type Fetched =
  | { status: 304 }
  | {
      status: 200;
      body: string;
      /** 실제로 받은 주소(리디렉션 뒤). 글의 상대 링크는 이것을 기준으로 푼다 */
      finalUrl: string;
      etag: string | null;
      lastModified: string | null;
    };

/** 응답 본문을 상한까지 바이트로 읽는다. 넘으면 끊고 실패 - 압축을 푼 뒤의 크기를 센다 */
async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > max) throw new FetchFail('응답이 너무 큽니다');
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw new FetchFail('응답이 너무 큽니다');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** 이 피드가 가도 되는 주소인가. https이고 허용 호스트이고 기본 포트 */
export function allowedFeedUrl(feed: CatalogFeed, url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    (url.port === '' || url.port === '443') &&
    !url.username &&
    !url.password &&
    allowedHostsOf(feed).includes(url.hostname)
  );
}

/** 피드 하나를 받는다. 조건부 GET, 리디렉션 직접 따라가기, 크기 상한 */
export async function fetchFeed(
  feed: CatalogFeed,
  prev: { etag: string | null; lastModified: string | null },
  signal: AbortSignal,
): Promise<Fetched> {
  let url = new URL(feed.url);
  for (let hop = 0; ; hop++) {
    if (!allowedFeedUrl(feed, url)) throw new FetchFail('허용하지 않은 주소로 이동했습니다');
    const headers: Record<string, string> = {
      'user-agent': USER_AGENT,
      accept:
        'application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, */*;q=0.8',
    };
    // 조건부 GET은 처음 주소(카탈로그 주소)에만 싣는다. 그래서 검증값도 리디렉션 없이 받은 응답의 것만
    // 저장한다(아래) - 리디렉션된 곳의 ETag를 처음 주소에 보내면 서로 다른 자원의 값이 섞인다
    if (hop === 0 && prev.etag) headers['if-none-match'] = prev.etag;
    if (hop === 0 && prev.lastModified) headers['if-modified-since'] = prev.lastModified;
    const res = await fetch(url.href, { headers, redirect: 'manual', signal, cache: 'no-store' });
    if (res.status >= 300 && res.status < 400 && res.status !== 304) {
      const loc = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!loc || hop >= MAX_REDIRECTS) throw new FetchFail('리디렉션이 너무 많습니다');
      const next = new URL(loc, url);
      if (res.status === 301 || res.status === 308) {
        // 카탈로그 주소를 고칠 신호다. 실패로 적지 않고 로그만 남긴다
        console.warn(`[reading] ${feed.slug} 피드가 옮겨졌습니다: ${next.href}`);
      }
      url = next;
      continue;
    }
    if (res.status === 304) {
      await res.body?.cancel().catch(() => {});
      return { status: 304 };
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new FetchFail(`HTTP ${res.status}`, BLOCKED_STATUS.has(res.status));
    }
    const bytes = await readCapped(res, MAX_BYTES);
    const direct = hop === 0;
    return {
      status: 200,
      body: decodeBytes(bytes, res.headers.get('content-type')),
      finalUrl: url.href,
      etag: direct ? (res.headers.get('etag')?.slice(0, 200) ?? null) : null,
      lastModified: direct ? (res.headers.get('last-modified')?.slice(0, 64) ?? null) : null,
    };
  }
}

type RawItem = { title?: unknown; link?: unknown; guid?: unknown; date?: unknown; summary?: unknown };

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const textOf = (v: unknown): string | undefined =>
  str(v) ?? (v && typeof v === 'object' ? str((v as { value?: unknown }).value) : undefined);
const firstDate = (dc: unknown): string | undefined => {
  const o = dc as { dates?: unknown[]; date?: unknown } | undefined;
  return str(o?.dates?.[0]) ?? str(o?.date);
};

/** 링크가 없는 RSS 글은 guid가 절대 주소이고 permalink일 때만 링크로 쓴다 */
const permalinkOf = (guid: unknown): string | undefined => {
  const g = guid as { isPermaLink?: boolean; value?: unknown } | undefined;
  const v = str(g?.value);
  return v && g?.isPermaLink !== false && /^https?:\/\//i.test(v) ? v : undefined;
};

/** 형식마다 다른 feedsmith 결과를 글 목록 하나로 편다 */
function rawItems(text: string): RawItem[] {
  // 제어문자가 섞이면 XML 파서가 깨진다(Medium 본문의 \b). 탭·줄바꿈만 남기고 걷는다
  const clean = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const parsed = parseFeed(clean);
  switch (parsed.format) {
    case 'rss':
    case 'rdf': {
      const items = (parsed.feed.items ?? []) as Record<string, unknown>[];
      return items.map((i) => ({
        title: i.title,
        link: i.link ?? permalinkOf(i.guid),
        guid: textOf(i.guid) ?? str((i.rdf as { about?: string } | undefined)?.about),
        date: str(i.pubDate) ?? firstDate(i.dc) ?? firstDate(i.dcterms),
        summary: i.description,
      }));
    }
    case 'atom': {
      const entries = (parsed.feed.entries ?? []) as Record<string, unknown>[];
      return entries.map((e) => {
        const links = (e.links ?? []) as { href?: string; rel?: string }[];
        const link = links.find((l) => !l.rel || l.rel === 'alternate') ?? links[0];
        return {
          title: textOf(e.title),
          link: link?.href,
          guid: e.id,
          date: str(e.published) ?? str(e.updated),
          summary: textOf(e.summary) ?? textOf(e.content),
        };
      });
    }
    case 'json': {
      const items = (parsed.feed.items ?? []) as Record<string, unknown>[];
      return items.map((i) => ({
        title: i.title,
        link: i.url ?? i.external_url,
        guid: i.id,
        date: str(i.date_published) ?? str(i.date_modified),
        summary: i.summary,
      }));
    }
  }
}

/**
 * 피드 본문을 넣을 글 목록으로. 링크는 피드 주소 기준 절대 주소로 풀고 http/https만 남긴다.
 * 날짜를 못 읽거나 미래면 지금. 60일 지난 글은 버린다(지운 뒤 다시 들어오지 않게).
 * 날짜 순 최신 30건만.
 */
export function normalizeFeed(text: string, feedUrl: string, now: Date): NewFeedItem[] {
  const nowStr = utcString(now);
  const oldest = now.getTime() - KEEP_DAYS * 86_400_000;
  const seen = new Set<string>();
  const out: (NewFeedItem & { t: number; i: number })[] = [];
  rawItems(text).forEach((r, i) => {
    const url = httpUrl(r.link, feedUrl);
    if (!url) return;
    let title = typeof r.title === 'string' ? plainText(r.title, 200) : '';
    if (!title && typeof r.summary === 'string') title = plainText(r.summary, 80);
    if (!title) return;
    const date = parseFeedDate(r.date);
    const published = date && date.getTime() <= now.getTime() ? date : null;
    const t = published ? published.getTime() : now.getTime();
    if (t < oldest) return;
    const guid = typeof r.guid === 'string' && r.guid.trim() ? r.guid.trim() : null;
    const key = guid ? `g:${guid}` : `u:${canonicalUrl(url)}`;
    const guidHash = sha256(key);
    if (seen.has(guidHash)) return;
    seen.add(guidHash);
    out.push({
      guidHash,
      title,
      url,
      publishedAt: published ? utcString(published) : null,
      sortAt: published ? utcString(published) : nowStr,
      t,
      i,
    });
  });
  // 최신 먼저. 날짜가 같으면(날짜 없는 피드) 피드에 적힌 순서
  out.sort((a, b) => b.t - a.t || a.i - b.i);
  return out.slice(0, ITEMS_PER_FETCH).map((r) => ({
    guidHash: r.guidHash,
    title: r.title,
    url: r.url,
    publishedAt: r.publishedAt,
    sortAt: r.sortAt,
  }));
}

/** 짧은 실패 문구. feed.fetch_error에 들어가고 구독 설정 줄의 '가져오지 못함' 근거다 */
function failText(err: unknown): string {
  if (err instanceof FetchFail) return err.message;
  const name = (err as { name?: string })?.name;
  if (name === 'TimeoutError' || name === 'AbortError') return '시간 초과';
  if (err instanceof Error && /Invalid feed|Malformed|not.*feed|unrecognized/i.test(`${err.name} ${err.message}`))
    return '피드 형식이 아닙니다';
  return '가져오지 못했습니다';
}

/** 임대를 잡는다. 1이면 내 차례 - 둘이 거의 동시에 열어도 한 번만 받는다 */
async function claimLease(feedId: number): Promise<boolean> {
  const r = await db.execute(
    `UPDATE feed SET lease_until = CURRENT_TIMESTAMP + INTERVAL 60 SECOND
      WHERE id = ? AND (lease_until IS NULL OR lease_until < CURRENT_TIMESTAMP)`,
    [feedId],
  );
  return r.affectedRows === 1;
}

type Outcome = 'ok' | 'failed' | 'skipped';

async function refreshOne(feed: CatalogFeed, deadline: AbortSignal): Promise<Outcome> {
  const feedId = await transaction((tx) => ensureFeedId(tx, feed.slug));
  if (!(await claimLease(feedId))) return 'skipped';
  const prev = await db.queryOne<{ etag: string | null; last_modified: string | null }>(
    `SELECT etag, last_modified FROM feed WHERE id = ?`,
    [feedId],
  );
  let result: Fetched;
  try {
    result = await fetchFeed(
      feed,
      { etag: prev?.etag ?? null, lastModified: prev?.last_modified ?? null },
      AbortSignal.any([AbortSignal.timeout(PER_FEED_MS), deadline]),
    );
  } catch (err) {
    if (deadline.aborted) {
      // 우리 쪽 전체 마감이다. 상대 잘못이 아니므로 실패로 세지 않고 임대만 푼다 - 다음에 연다
      await db.execute(`UPDATE feed SET lease_until = NULL WHERE id = ?`, [feedId]);
      return 'skipped';
    }
    const blocked = err instanceof FetchFail && err.blocked;
    // 막혔으면 로그로 알린다 - 카탈로그에서 뺄지 사람이 정한다
    if (blocked) console.warn(`[reading] ${feed.slug} 막힘(${err.message}) - 24시간 뒤에 다시 본다`);
    await recordFeedError(db, feedId, failText(err), blocked);
    return 'failed';
  }
  let items: NewFeedItem[] | null = null;
  if (result.status === 200) {
    try {
      items = normalizeFeed(result.body, result.finalUrl, new Date());
    } catch (err) {
      await recordFeedError(db, feedId, failText(err));
      return 'failed';
    }
  }
  const meta =
    result.status === 200
      ? { etag: result.etag, lastModified: result.lastModified }
      : { etag: null, lastModified: null };
  try {
    await transaction((tx) => storeFeedResult(tx, feedId, items, meta));
    return 'ok';
  } catch (err) {
    console.error(`[reading] ${feed.slug} 저장 실패`, err);
    await recordFeedError(db, feedId, '저장하지 못했습니다').catch(() => {});
    return 'failed';
  }
}

/**
 * 그 slug들을 가져와 저장한다. 동시 4개(**호스트는 하나씩** - Medium·feedburner처럼 한 호스트에 피드가
 * 여럿이면 차례로 받는다. 같은 곳에 동시에 몰리면 요청 제한에 걸린다), 피드당 8초, 전체 12초. **던지지 않는다** - 실패는
 * feed.fetch_error에 남고 화면은 지금 있는 글로 그린다. 전체 마감 안에 못 끝낸 것은 다음에 연다.
 * `{ fetched, failed }` = 받아 저장한 피드 수(304 포함), 실패한 피드 수. 남이 가져오는 중이거나 마감에
 * 걸린 것은 어느 쪽에도 세지 않는다.
 */
export async function refreshFeeds(
  slugs: string[],
  totalMs = TOTAL_MS,
): Promise<{ fetched: number; failed: number }> {
  const out = { fetched: 0, failed: 0 };
  const feeds = [...new Set(slugs)].map(feedBySlug).filter((f): f is CatalogFeed => !!f);
  if (feeds.length === 0) return out;
  const deadline = AbortSignal.timeout(totalMs);
  // 호스트마다 한 줄. 일꾼은 줄을 통째로 맡아 그 안을 차례로 받는다
  const byHost = new Map<string, CatalogFeed[]>();
  for (const f of feeds) {
    const host = new URL(f.url).hostname;
    byHost.set(host, [...(byHost.get(host) ?? []), f]);
  }
  const groups = [...byHost.values()];
  let next = 0;
  const worker = async () => {
    while (next < groups.length && !deadline.aborted) {
      for (const feed of groups[next++]) {
        if (deadline.aborted) break;
        try {
          const r = await refreshOne(feed, deadline);
          if (r === 'ok') out.fetched++;
          else if (r === 'failed') out.failed++;
        } catch (err) {
          out.failed++;
          console.error(`[reading] ${feed.slug} 가져오기 실패`, err);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, groups.length) }, worker));
  return out;
}

/** 새로고침(지금 당장)의 하한. 이보다 최근에 가져온 피드는 눌러도 다시 받지 않는다 */
export const FORCE_MIN_SEC = 600;

/**
 * 새로고침 버튼이 가져올 slug - 3시간을 기다리지 않고 내 구독 전부, 단 10분 안에 가져온 것, 실패해서
 * 물러나 있는 것(6·12·24시간), 남이 가져오는 중인 것은 뺀다. 버튼이 막힌 곳을 다시 두드리지 않게
 */
export async function forceFeeds(viewer: string, d: Db = db): Promise<string[]> {
  const rows = await d.query<{ slug: string }>(
    `SELECT f.slug FROM feed_sub s JOIN feed f ON f.id = s.feed_id
      WHERE s.book_id = ? AND s.kakao_id = ?
        AND (f.fetched_at IS NULL OR TIMESTAMPDIFF(SECOND, f.fetched_at, CURRENT_TIMESTAMP) >= ${FORCE_MIN_SEC})
        AND (f.fail_count = 0 OR f.fetched_at IS NULL
             OR TIMESTAMPDIFF(MINUTE, f.fetched_at, CURRENT_TIMESTAMP) >= (${STALE_MIN} << LEAST(f.fail_count, 3)))
        AND (f.lease_until IS NULL OR f.lease_until < CURRENT_TIMESTAMP)`,
    [BOOK_ID, viewer],
  );
  return rows.map((r) => r.slug).filter((s) => feedBySlug(s));
}
