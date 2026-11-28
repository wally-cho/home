import 'server-only';
import { cache } from 'react';
import { db, BOOK_ID, type Db } from '../db';
import { FEEDS, LINK_SLUG, feedBySlug, type CatalogFeed, type CategoryKey } from './catalog';
import { hostLabel } from './text';

/**
 * 읽을거리의 읽기. 전부 **보는 사람 기준**이다(구독·보관이 사람별). 시각은 UTC 문자열로 내보낸다 -
 * DATETIME을 그대로 넘기면 mysql2가 Date로 바꿔 화면에서 시간대가 꼬인다.
 *
 * `getReadingList`는 cache()로 묶지 않는다 - 화면이 가져오기 전후로 다시 읽는다(일정의 getEvents와
 * 같은 이유). 나머지는 요청 안에서 한 번만 돈다.
 */

export type ReadingItem = {
  id: number;
  title: string;
  /** http/https만. 새 탭으로 연다 */
  url: string;
  /** 피드 이름. 링크 저장이면 주소의 호스트 */
  source: string;
  /** 카탈로그 slug, 링크 저장이면 'link' */
  feed: string;
  /** UTC 'YYYY-MM-DD HH:MM:SS'. 게시 시각(없거나 미래면 처음 본 시각) - 묶음·정렬 기준 */
  at: string;
  /**
   * 피드가 게시 시각을 줬는가(published_at이 있고 미래가 아님). false면 `at`은 처음 본 시각이라 화면은 상대
   * 시각(`방금`)을 빼고 출처만 쓴다. 링크 저장 글도 false다
   */
  dated: boolean;
  saved: boolean;
};

export type SavedItem = ReadingItem & { savedAt: string };

export type SubscriptionRow = {
  slug: string;
  name: string;
  site: string;
  /** 카탈로그의 빈도 글자('하루 50건'). 없으면 화면은 사이트 호스트 */
  rate?: string;
  category: CategoryKey;
  bundle: CatalogFeed['bundle'];
  /** 해외 피드 - 이름 옆에 `해외` */
  foreign: boolean;
  subscribed: boolean;
  /** 두 번 넘게 잇달아 실패했다(fail_count >= 2) → '가져오지 못함'. 한 번은 일시적일 수 있다 */
  failing: boolean;
};

export type ReadingStatus = {
  /** 내 구독 피드 중 가장 최근에 **성공한** 가져오기(UTC). 한 번도 없으면 null */
  fetchedAt: string | null;
  /** 내 구독 중 가져오지 못하는(fail_count >= 2) 피드 수 */
  failing: number;
};

/** 요약 목록의 범위: 오늘을 넣어 7일(KST), 피드마다 하루 3건, 상한을 건 뒤 최신 120건 */
export const LIST_DAYS = 7;
export const PER_FEED_PER_DAY = 3;
export const LIST_MAX = 120;
/** 가져오지 못함으로 보는 잇단 실패 수 */
export const FAILING_AFTER = 2;

const AT = (col: string) => `DATE_FORMAT(${col}, '%Y-%m-%d %H:%i:%s')`;

type ItemRow = { id: number; title: string; url: string; feed: string; at: string; dated: number; saved: number };

function sourceOf(feed: string, url: string): string | null {
  if (feed === LINK_SLUG) return hostLabel(url);
  return feedBySlug(feed)?.name ?? null;
}

const KST_MS = 9 * 3600_000;

/** 그 시각의 KST 날짜 'YYYY-MM-DD' */
export function kstYmd(now: Date): string {
  return new Date(now.getTime() + KST_MS).toISOString().slice(0, 10);
}

/** KST 날짜의 자정을 UTC 문자열로(sort_at은 UTC로 저장돼 있다) */
function kstMidnightUtc(ymd: string, backDays = 0): string {
  const t = new Date(`${ymd}T00:00:00+09:00`).getTime() - backDays * 86_400_000;
  return new Date(t).toISOString().slice(0, 19).replace('T', ' ');
}

export type VisibleItem = ReadingItem & {
  /** sort_at의 KST 날짜 - 묶음(오늘·어제·지난 며칠) 기준 */
  day: string;
  /** UTC. 알림의 '새 글' 기준 */
  firstSeenAt: string;
};

/**
 * **보이는 글** - 요약 목록·허브 카드의 `오늘 N건`·알림의 `새 글 N개`가 모두 이것 하나를 센다.
 * 셋이 다른 규칙으로 세면 알림은 `새 글 9개`인데 요약에는 6줄이 있는 일이 생긴다.
 *
 *   - 내가 구독한 피드의 글, 오늘을 넣어 7일(KST)
 *   - 한 피드가 하루(KST)에 3건까지, 최신순 - 하루 50건 오는 뉴스가 월 2건짜리 블로그를 묻지 않게
 *   - 상한을 건 뒤 최신순 전부(목록은 이 중 120건을 쓴다)
 */
export async function visibleItems(viewer: string, now: Date = new Date(), d: Db = db): Promise<VisibleItem[]> {
  const since = kstMidnightUtc(kstYmd(now), LIST_DAYS - 1);
  const rows = await d.query<ItemRow & { day: string; first_seen_at: string }>(
    `SELECT id, title, url, feed, at, dated, day, first_seen_at, saved FROM (
       SELECT i.id, i.title, i.url, f.slug AS feed, ${AT('i.sort_at')} AS at,
              (i.published_at IS NOT NULL) AS dated,
              DATE_FORMAT(i.sort_at + INTERVAL 9 HOUR, '%Y-%m-%d') AS day,
              ${AT('i.first_seen_at')} AS first_seen_at,
              (sv.item_id IS NOT NULL) AS saved, i.sort_at,
              ROW_NUMBER() OVER (
                PARTITION BY i.feed_id, DATE(i.sort_at + INTERVAL 9 HOUR)
                ORDER BY i.sort_at DESC, i.id DESC) AS rn
         FROM feed_sub s
         JOIN feed f ON f.id = s.feed_id
         JOIN feed_item i ON i.feed_id = f.id
         LEFT JOIN feed_save sv
           ON sv.book_id = s.book_id AND sv.kakao_id = s.kakao_id AND sv.item_id = i.id
          AND sv.deleted_at IS NULL
        WHERE s.book_id = ? AND s.kakao_id = ? AND i.sort_at >= ?
     ) x
     WHERE rn <= ${PER_FEED_PER_DAY}
     ORDER BY sort_at DESC, id DESC`,
    [BOOK_ID, viewer, since],
  );
  return rows.flatMap((r) => {
    const source = sourceOf(r.feed, r.url);
    if (!source) return [];
    return [
      {
        id: Number(r.id),
        title: r.title,
        url: r.url,
        feed: r.feed,
        at: r.at,
        dated: Number(r.dated) === 1,
        source,
        saved: Number(r.saved) === 1,
        day: r.day,
        firstSeenAt: r.first_seen_at,
      },
    ];
  });
}

/** 요약: 보이는 글의 최신 120건. 묶음은 `at`(UTC)을 KST로 바꿔 화면이 한다 */
export async function getReadingList(
  viewer: string,
  d: Db = db,
  now: Date = new Date(),
): Promise<ReadingItem[]> {
  return (await visibleItems(viewer, now, d))
    .slice(0, LIST_MAX)
    .map((v) => ({
      id: v.id,
      title: v.title,
      url: v.url,
      source: v.source,
      feed: v.feed,
      at: v.at,
      dated: v.dated,
      saved: v.saved,
    }));
}

/**
 * 요약의 동기화 줄 `{ago} 가져옴 · 2곳 가져오지 못함`. cache()로 묶지 않는다 - 가져오기 전후로 다시 읽는다
 */
export async function getReadingStatus(viewer: string, d: Db = db): Promise<ReadingStatus> {
  const rows = await d.query<{ slug: string; fetched_at: string | null; failing: number }>(
    `SELECT f.slug,
            IF(f.fetch_error IS NULL, ${AT('f.fetched_at')}, NULL) AS fetched_at,
            (f.fetch_error IS NOT NULL AND f.fail_count >= ${FAILING_AFTER}) AS failing
       FROM feed_sub s JOIN feed f ON f.id = s.feed_id
      WHERE s.book_id = ? AND s.kakao_id = ?`,
    [BOOK_ID, viewer],
  );
  const mine = rows.filter((r) => feedBySlug(r.slug));
  const fetched = mine.map((r) => r.fetched_at).filter((x): x is string => !!x).sort();
  return {
    fetchedAt: fetched.at(-1) ?? null,
    failing: mine.filter((r) => Number(r.failing) === 1).length,
  };
}

/** 보관: 내가 보관한 글(피드 글 + 링크 저장), 최근 보관 순 */
export const getSavedList = cache(async function getSavedList(
  viewer: string,
  d: Db = db,
): Promise<SavedItem[]> {
  const rows = await d.query<ItemRow & { saved_at: string }>(
    `SELECT i.id, i.title, i.url, f.slug AS feed, ${AT('i.sort_at')} AS at,
            (i.published_at IS NOT NULL) AS dated, 1 AS saved,
            ${AT('sv.saved_at')} AS saved_at
       FROM feed_save sv
       JOIN feed_item i ON i.id = sv.item_id
       JOIN feed f ON f.id = i.feed_id
      WHERE sv.book_id = ? AND sv.kakao_id = ? AND sv.deleted_at IS NULL AND f.book_id = ?
      ORDER BY sv.saved_at DESC, i.id DESC`,
    [BOOK_ID, viewer, BOOK_ID],
  );
  // 카탈로그에서 빠진 피드의 글도 보관에는 남긴다 - 이름은 호스트로
  return rows.map(({ saved_at, ...r }) => ({
    ...r,
    id: Number(r.id),
    source: sourceOf(r.feed, r.url) ?? hostLabel(r.url),
    dated: Number(r.dated) === 1,
    saved: true,
    savedAt: saved_at,
  }));
});

/** 구독 설정: 카탈로그 전부(카탈로그 순서) + 내 구독 여부 + 실패 표시 */
export const getSubscriptions = cache(async function getSubscriptions(
  viewer: string,
  d: Db = db,
): Promise<SubscriptionRow[]> {
  const [mine, failing] = await Promise.all([
    d.query<{ slug: string }>(
      `SELECT f.slug FROM feed_sub s JOIN feed f ON f.id = s.feed_id
        WHERE s.book_id = ? AND s.kakao_id = ?`,
      [BOOK_ID, viewer],
    ),
    d.query<{ slug: string }>(
      `SELECT slug FROM feed WHERE book_id = ? AND fetch_error IS NOT NULL AND fail_count >= ${FAILING_AFTER}`,
      [BOOK_ID],
    ),
  ]);
  const sub = new Set(mine.map((r) => r.slug));
  const bad = new Set(failing.map((r) => r.slug));
  return FEEDS.map((f) => ({
    slug: f.slug,
    name: f.name,
    site: f.site,
    ...(f.rate ? { rate: f.rate } : {}),
    category: f.category,
    bundle: f.bundle,
    foreign: f.foreign === true,
    subscribed: sub.has(f.slug),
    failing: bad.has(f.slug),
  }));
});

/** 내가 구독한 피드 수(카탈로그에 있는 것만). 요약 빈 상태 판단용 */
export const countSubscriptions = cache(async function countSubscriptions(
  viewer: string,
  d: Db = db,
): Promise<number> {
  const rows = await d.query<{ slug: string }>(
    `SELECT f.slug FROM feed_sub s JOIN feed f ON f.id = s.feed_id
      WHERE s.book_id = ? AND s.kakao_id = ?`,
    [BOOK_ID, viewer],
  );
  return rows.filter((r) => feedBySlug(r.slug)).length;
});
