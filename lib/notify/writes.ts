import 'server-only';
import { BOOK_ID, type Db } from '../db';
import { sha256 } from '../reading/text';
import type { NotifyPrefInput, PushSubscriptionInput } from '../validate';

/**
 * 알림의 쓰기(기기 구독·설정). 첫 인자는 `tx: Db`다. `'use server'`가 아니다.
 * 사람별이다 - 모든 문장이 book_id와 kakao_id로 거른다.
 */

/**
 * 기기 구독을 저장한다. 같은 endpoint면 갈아끼운다 - 앱을 열 때마다 맞추고(iOS가 조용히 바꾼 키를
 * 흡수한다), 한 기기를 둘이 번갈아 쓰면 사람도 바뀐다(마지막에 저장한 사람의 것이 된다).
 *
 * 푸시 서버가 죽었다고 한 endpoint(gone_at)면 저장하지 않고 `{ resubscribe: true }` - 브라우저가 죽은 구독을
 * 쥐고 있는 것이다. 화면은 그 구독을 끊고 새로 구독해 다시 저장한다(새 endpoint).
 */
export async function upsertPushSubscription(
  tx: Db,
  viewer: string,
  sub: PushSubscriptionInput,
): Promise<{ resubscribe: boolean }> {
  const hash = sha256(sub.endpoint);
  const dead = await tx.queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM push_subscription WHERE endpoint_hash = ? AND gone_at IS NOT NULL`,
    [hash],
  );
  if (Number(dead?.n ?? 0) > 0) return { resubscribe: true };
  await tx.execute(
    `INSERT INTO push_subscription (book_id, kakao_id, endpoint, endpoint_hash, p256dh, auth, label)
       VALUES (?, ?, ?, ?, ?, ?, ?) AS n
       ON DUPLICATE KEY UPDATE
         kakao_id = n.kakao_id, endpoint = n.endpoint, p256dh = n.p256dh, auth = n.auth,
         label = COALESCE(n.label, push_subscription.label), last_seen_at = CURRENT_TIMESTAMP`,
    [BOOK_ID, viewer, sub.endpoint, hash, sub.p256dh, sub.auth, sub.label],
  );
  return { resubscribe: false };
}

/** 이 기기 끄기. 내 줄만 지운다 */
export async function removePushSubscription(tx: Db, viewer: string, endpoint: string): Promise<void> {
  await tx.execute(
    `DELETE FROM push_subscription WHERE endpoint_hash = ? AND book_id = ? AND kakao_id = ?`,
    [sha256(endpoint), BOOK_ID, viewer],
  );
}

/** 알림 설정 한 줄(사람 x 종류) */
export async function writeNotifyPref(
  tx: Db,
  viewer: string,
  kind: string,
  pref: NotifyPrefInput,
): Promise<void> {
  await tx.execute(
    `INSERT INTO notify_pref (book_id, kakao_id, kind, enabled, at_min, days)
       VALUES (?, ?, ?, ?, ?, ?) AS n
       ON DUPLICATE KEY UPDATE enabled = n.enabled, at_min = n.at_min, days = n.days,
         updated_at = CURRENT_TIMESTAMP`,
    [BOOK_ID, viewer, kind, pref.enabled ? 1 : 0, pref.atMin, pref.days],
  );
}
