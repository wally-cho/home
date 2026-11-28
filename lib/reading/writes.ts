import 'server-only';
import { BOOK_ID, type Db } from '../db';
import { FEEDS, LINK_SLUG, feedBySlug } from './catalog';
import { canonicalUrl, sha256 } from './text';
import { InputError } from '../validate';

/**
 * 읽을거리의 쓰기. 첫 인자는 언제나 `tx: Db`다(lib/writes.ts와 같은 규칙) - 테스트가 액션 없이
 * 부른다. `'use server'`가 아니다. 할 일의 쓰기가 lib/todo.ts에 있는 것처럼 이 영역의 쓰기는 여기 둔다.
 *
 * 구독·보관은 **사람별이다**(kakao_id). 모든 문장이 book_id와 kakao_id로 거른다.
 * 트랜잭션 안에서 fetch를 부르지 않는다 - 가져오기(lib/reading/fetch.ts)는 받은 뒤에 이 함수들을 부른다.
 */

/** 피드 줄의 id. 없으면 만든다(카탈로그 slug와 'link'만) */
export async function ensureFeedId(tx: Db, slug: string): Promise<number> {
  await tx.execute(`INSERT IGNORE INTO feed (book_id, slug) VALUES (?, ?)`, [BOOK_ID, slug]);
  const row = await tx.queryOne<{ id: number }>(`SELECT id FROM feed WHERE book_id = ? AND slug = ?`, [
    BOOK_ID,
    slug,
  ]);
  if (!row) throw new Error(`피드 줄을 만들지 못했습니다: ${slug}`);
  return Number(row.id);
}

/** 내가 구독한 slug, 카탈로그 순서. 카탈로그에서 빠진 피드는 세지 않는다 */
export async function subscribedSlugs(d: Db, viewer: string): Promise<string[]> {
  const rows = await d.query<{ slug: string }>(
    `SELECT f.slug FROM feed_sub s JOIN feed f ON f.id = s.feed_id
      WHERE s.book_id = ? AND s.kakao_id = ?`,
    [BOOK_ID, viewer],
  );
  const mine = new Set(rows.map((r) => r.slug));
  return FEEDS.filter((f) => mine.has(f.slug)).map((f) => f.slug);
}

/** 구독을 더한다. 이미 있으면 그대로 */
export async function addSubscriptions(tx: Db, viewer: string, slugs: string[]): Promise<void> {
  for (const slug of slugs) {
    if (!feedBySlug(slug)) continue;
    const feedId = await ensureFeedId(tx, slug);
    await tx.execute(
      `INSERT IGNORE INTO feed_sub (book_id, kakao_id, feed_id) VALUES (?, ?, ?)`,
      [BOOK_ID, viewer, feedId],
    );
  }
}

/** 구독을 끊는다. 없으면 조용히 끝난다 */
export async function removeSubscription(tx: Db, viewer: string, slug: string): Promise<void> {
  await tx.execute(
    `DELETE s FROM feed_sub s JOIN feed f ON f.id = s.feed_id
      WHERE s.book_id = ? AND s.kakao_id = ? AND f.book_id = ? AND f.slug = ?`,
    [BOOK_ID, viewer, BOOK_ID, slug],
  );
}

/**
 * 구독을 이 목록 그대로 맞춘다(설정 화면의 즉시 저장 - 가장 새 상태 하나를 보낸다).
 * 빠진 것은 끊고 새 것은 더한다. `IN (?)`를 쓰지 않으려고 차이를 JS에서 구한다.
 */
export async function replaceSubscriptions(tx: Db, viewer: string, slugs: string[]): Promise<void> {
  const want = new Set(slugs.filter((s) => feedBySlug(s)));
  const rows = await tx.query<{ slug: string }>(
    `SELECT f.slug FROM feed_sub s JOIN feed f ON f.id = s.feed_id
      WHERE s.book_id = ? AND s.kakao_id = ? FOR UPDATE`,
    [BOOK_ID, viewer],
  );
  const have = new Set(rows.map((r) => r.slug));
  for (const slug of have) if (!want.has(slug)) await removeSubscription(tx, viewer, slug);
  await addSubscriptions(
    tx,
    viewer,
    [...want].filter((s) => !have.has(s)),
  );
}

/** 이 book의 글인지 잠가 읽는다. 없으면(정리됐거나 남의 것) 오류 - 화면은 새로고침을 권한다 */
async function lockItem(tx: Db, itemId: number): Promise<void> {
  const row = await tx.queryOne<{ id: number }>(
    `SELECT i.id FROM feed_item i JOIN feed f ON f.id = i.feed_id
      WHERE i.id = ? AND f.book_id = ? FOR UPDATE`,
    [itemId, BOOK_ID],
  );
  if (!row) throw new InputError('글이 지워졌습니다. 새로고침해 주세요');
}

/**
 * 보관한다. 이미 보관이면 그대로(보관 시각도 그대로). 해제했던 것이면 지금 다시 보관한 것으로 -
 * 목록 맨 위로 온다. `saved_at`을 `deleted_at`보다 먼저 적는다(MySQL은 왼쪽부터 고친다).
 */
export async function saveItemRow(tx: Db, viewer: string, itemId: number): Promise<void> {
  await lockItem(tx, itemId);
  await tx.execute(
    `INSERT INTO feed_save (book_id, kakao_id, item_id) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         saved_at = IF(deleted_at IS NULL, saved_at, CURRENT_TIMESTAMP),
         deleted_at = NULL`,
    [BOOK_ID, viewer, itemId],
  );
}

/** 보관 해제(소프트). 5초 되돌리기가 restoreSavedRow로 원래 자리에 살린다 */
export async function unsaveItemRow(tx: Db, viewer: string, itemId: number): Promise<void> {
  await tx.execute(
    `UPDATE feed_save SET deleted_at = CURRENT_TIMESTAMP
      WHERE book_id = ? AND kakao_id = ? AND item_id = ? AND deleted_at IS NULL`,
    [BOOK_ID, viewer, itemId],
  );
}

/** 보관 해제 되돌리기. 보관 시각은 그대로 두어 목록 자리가 바뀌지 않는다 */
export async function restoreSavedRow(tx: Db, viewer: string, itemId: number): Promise<void> {
  await tx.execute(
    `UPDATE feed_save SET deleted_at = NULL
      WHERE book_id = ? AND kakao_id = ? AND item_id = ? AND deleted_at IS NOT NULL`,
    [BOOK_ID, viewer, itemId],
  );
}

/**
 * 링크를 보관에 넣는다. 글은 'link' 가상 피드 아래 한 줄이고, 같은 주소(조각·utm 꼬리를 뗀 것)면
 * 둘이 같은 줄을 각자 보관한다. 앞서 제목을 못 가져와 주소가 제목이던 줄은 이번 제목으로 고친다.
 * `already` = 이미 보관에 있었다.
 */
export async function saveLinkRow(
  tx: Db,
  viewer: string,
  url: string,
  title: string,
): Promise<{ id: number; title: string; already: boolean }> {
  const feedId = await ensureFeedId(tx, LINK_SLUG);
  // 링크 피드는 가져오지 않아 가져올 때의 정리가 돌지 않는다. 저장할 때 같은 규칙으로 정리한다 -
  // 60일 지난, 아무도 보관하지 않은(해제했거나 처음부터 없는) 링크 글
  await pruneFeed(tx, feedId);
  await tx.execute(
    `INSERT INTO feed_item (feed_id, guid_hash, title, url, sort_at)
       VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP) AS n
       ON DUPLICATE KEY UPDATE
         title = IF(feed_item.title = feed_item.url, n.title, feed_item.title)`,
    [feedId, sha256(canonicalUrl(url)), title, url],
  );
  const item = await tx.queryOne<{ id: number; title: string }>(
    `SELECT id, title FROM feed_item WHERE feed_id = ? AND guid_hash = ? FOR UPDATE`,
    [feedId, sha256(canonicalUrl(url))],
  );
  if (!item) throw new Error('링크를 저장하지 못했습니다');
  const id = Number(item.id);
  const live = await tx.queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM feed_save
      WHERE book_id = ? AND kakao_id = ? AND item_id = ? AND deleted_at IS NULL`,
    [BOOK_ID, viewer, id],
  );
  const already = Number(live?.n ?? 0) > 0;
  if (!already) await saveItemRow(tx, viewer, id);
  return { id, title: item.title, already };
}

export type NewFeedItem = {
  guidHash: string;
  title: string;
  url: string;
  /** UTC 'YYYY-MM-DD HH:MM:SS' 또는 null */
  publishedAt: string | null;
  /** UTC. 게시 시각, 없거나 미래면 지금 */
  sortAt: string;
};

/** 보관 기간. 이보다 오래된 글은 넣지 않고, 가져올 때 지운다(보관한 글은 남긴다) */
export const KEEP_DAYS = 60;

/**
 * 가져온 결과를 저장한다(피드마다 짧은 트랜잭션 하나). 받은 글을 넣고(중복은 넘긴다), 가져오기
 * 상태를 성공으로 적고, 그 피드의 60일 지난 글 중 아무도 보관하지 않은 것을 지운다.
 * `items`가 null이면 304(바뀐 것 없음)다 - 상태만 적는다.
 *
 * INSERT IGNORE를 쓰지 않는다 - 중복 말고 CHECK 위반·잘림까지 경고로 삼킨다.
 */
export async function storeFeedResult(
  tx: Db,
  feedId: number,
  items: NewFeedItem[] | null,
  meta: { etag: string | null; lastModified: string | null },
): Promise<void> {
  if (items && items.length > 0) {
    await tx.insertMany(
      `INSERT INTO feed_item (feed_id, guid_hash, title, url, published_at, sort_at) VALUES ?
         ON DUPLICATE KEY UPDATE id = id`,
      items.map((i) => [feedId, i.guidHash, i.title, i.url, i.publishedAt, i.sortAt]),
    );
  }
  if (items) {
    await tx.execute(
      `UPDATE feed SET etag = ?, last_modified = ? WHERE id = ?`,
      [meta.etag, meta.lastModified, feedId],
    );
  }
  await tx.execute(
    `UPDATE feed SET fetched_at = CURRENT_TIMESTAMP, fetch_error = NULL, fail_count = 0, lease_until = NULL
      WHERE id = ?`,
    [feedId],
  );
  await pruneFeed(tx, feedId);
}

/** 그 피드의 60일 지난 글 중 살아 있는 보관이 없는 것을 지운다(해제된 보관 줄은 CASCADE로 같이) */
async function pruneFeed(tx: Db, feedId: number): Promise<void> {
  await tx.execute(
    `DELETE FROM feed_item
      WHERE feed_id = ? AND sort_at < CURRENT_TIMESTAMP - INTERVAL ${KEEP_DAYS} DAY
        AND NOT EXISTS (
          SELECT 1 FROM feed_save s WHERE s.item_id = feed_item.id AND s.deleted_at IS NULL)
      LIMIT 500`,
    [feedId],
  );
}

/**
 * 가져오기 실패를 적는다. **트랜잭션 밖, 롤백 뒤에** 한 문장으로 부른다(일정의 sync_error와 같다).
 * 실패해도 fetched_at을 올린다 - 안 올리면 죽은 피드를 화면을 열 때마다 두드린다.
 */
export async function recordFeedError(
  d: Db,
  feedId: number,
  error: string,
  blocked = false,
): Promise<void> {
  // 막혔으면(403·429) 실패 수를 3으로 올려 바로 가장 긴 간격(24시간)에 둔다
  await d.execute(
    `UPDATE feed SET fetch_error = ?, fetched_at = CURRENT_TIMESTAMP,
            fail_count = LEAST(GREATEST(fail_count + 1, ?), 10), lease_until = NULL
      WHERE id = ?`,
    [error.slice(0, 200), blocked ? 3 : 0, feedId],
  );
}
