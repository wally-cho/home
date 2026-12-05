import 'server-only';
import { db, BOOK_ID, type Db } from '../db';
import { kindByKey, topicOf } from './kinds';
import { sendToPerson, type SendResult } from './push';

/**
 * 알림 기록 겸 아웃박스(`notification`). `dedupe_key` UNIQUE가 중복을 막는다.
 *
 *   시각형  줄을 'sending'으로 **먼저 넣어 선점하고**(들어갔을 때만) 트랜잭션 밖에서 보낸다
 *   사건형  쓰는 트랜잭션 안에서 'pending'으로 넣고(`enqueue`) 커밋 뒤에 보낸다(`dispatchPending`).
 *           할 일이 롤백되면 알림도 같이 사라진다
 *
 * 알림은 "최대 한 번"이다. 'sending'에 멈춘 줄(재시작으로 끊긴 발송)은 다시 보내지 않고 닫는다.
 * INSERT IGNORE를 쓰지 않는다 - 중복 말고 CHECK 위반까지 삼킨다. 중복만 넘기는 ON DUPLICATE KEY다.
 */

export type OutboxMessage = {
  kakaoId: string;
  kind: string;
  dedupeKey: string;
  title: string;
  body: string;
  url: string;
};

const cut = (s: string, n: number) => [...s].slice(0, n).join('');

function row(m: OutboxMessage, status: string) {
  return [BOOK_ID, m.kakaoId, m.kind, m.dedupeKey.slice(0, 120), cut(m.title, 80), cut(m.body, 200), m.url.slice(0, 200), status];
}

async function insertOnce(d: Db, m: OutboxMessage, status: string, attempts: number): Promise<number | null> {
  const r = await d.execute(
    `INSERT INTO notification (book_id, kakao_id, kind, dedupe_key, title, body, url, status, attempts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${attempts})
       ON DUPLICATE KEY UPDATE id = id`,
    row(m, status),
  );
  // affectedRows로 가르지 않는다 - mysql2는 FOUND_ROWS로 붙어 중복(바뀐 것 없음)도 1을 준다.
  // 새 줄이 들어갔을 때만 insertId가 0보다 크다
  return Number(r.insertId) > 0 ? Number(r.insertId) : null;
}

/** 이 키가 이미 있는가(보냈거나 건너뛰었거나 보내는 중) */
export async function hasKey(dedupeKey: string, d: Db = db): Promise<boolean> {
  const r = await d.queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM notification WHERE book_id = ? AND dedupe_key = ?`,
    [BOOK_ID, dedupeKey],
  );
  return Number(r?.n ?? 0) > 0;
}

/** 시각형 선점. 줄이 들어갔으면 id(내 차례), 이미 있으면 null */
export function claim(m: OutboxMessage, d: Db = db): Promise<number | null> {
  return insertOnce(d, m, 'sending', 1);
}

/** 보낼 것이 없어 건너뛴 기록. 같은 날 다시 시도하지 않게, 다음 '새 글' 기준이 되게 남긴다 */
export async function recordSkipped(m: OutboxMessage, d: Db = db): Promise<void> {
  await insertOnce(d, m, 'skipped', 0);
}

/** 사건형. **쓰는 트랜잭션 안에서** 부른다(DB만 만진다). 커밋 뒤 `dispatchAfter`가 보낸다 */
export function enqueue(tx: Db, m: OutboxMessage): Promise<number | null> {
  return insertOnce(tx, m, 'pending', 0);
}

/** 보낸 결과를 적는다 */
export async function finish(id: number, result: SendResult, d: Db = db): Promise<void> {
  const ok = result.sent > 0;
  await d.execute(
    `UPDATE notification SET status = ?, error = ?, sent_at = IF(?, CURRENT_TIMESTAMP, sent_at) WHERE id = ?`,
    [ok ? 'sent' : 'failed', ok ? null : (result.error ?? '보내지 못했습니다').slice(0, 300), ok ? 1 : 0, id],
  );
}

/** 선점한 줄을 보내고 결과를 적는다 */
export async function deliver(id: number, m: OutboxMessage, d: Db = db): Promise<SendResult> {
  const kind = kindByKey(m.kind);
  // 사건형은 건마다 따로 띄운다 - 종류로 tag·topic을 묶으면 기록 두 건 중 앞의 것이 갈아끼워진다
  const event = kind?.type === 'event';
  const result = await sendToPerson(
    m.kakaoId,
    { title: m.title, body: m.body, url: m.url, tag: event ? m.dedupeKey : m.kind },
    { ttl: kind?.ttl ?? 86_400, ...(event ? {} : { topic: topicOf(m.kind) }) },
    d,
  );
  await finish(id, result, d);
  return result;
}

/**
 * 'pending'을 보낸다. ids가 있으면 그 줄만(커밋 직후), 없으면 남은 것 전부(틱이 줍는다).
 * 5분 넘은 pending은 보내지 않는다 - "방금 맡겼다"는 5분이 지나면 뉴스가 아니다(`closeStale`이 닫는다).
 * 줄마다 'pending' → 'sending'을 조건부 UPDATE로 잡아 둘이 같은 줄을 보내지 않는다.
 */
export async function dispatchPending(ids?: number[], d: Db = db): Promise<number> {
  const rows = ids
    ? (
        await Promise.all(
          ids.map((id) =>
            d.queryOne<PendingRow>(`SELECT ${PENDING_COLS} FROM notification WHERE id = ? AND status = 'pending'`, [id]),
          ),
        )
      ).filter((r): r is PendingRow => !!r)
    : await d.query<PendingRow>(
        `SELECT ${PENDING_COLS} FROM notification
          WHERE book_id = ? AND status = 'pending' AND created_at >= CURRENT_TIMESTAMP - INTERVAL 5 MINUTE
          ORDER BY id LIMIT 50`,
        [BOOK_ID],
      );
  let sent = 0;
  for (const r of rows) {
    const got = await d.execute(
      `UPDATE notification SET status = 'sending', attempts = attempts + 1 WHERE id = ? AND status = 'pending'`,
      [r.id],
    );
    if (got.affectedRows !== 1) continue;
    const res = await deliver(
      Number(r.id),
      { kakaoId: r.kakao_id, kind: r.kind, dedupeKey: r.dedupe_key, title: r.title, body: r.body, url: r.url },
      d,
    );
    if (res.sent > 0) sent++;
  }
  return sent;
}

type PendingRow = {
  id: number;
  kakao_id: string;
  kind: string;
  dedupe_key: string;
  title: string;
  body: string;
  url: string;
};
const PENDING_COLS = 'id, kakao_id, kind, dedupe_key, title, body, url';

/** 끊긴 발송을 닫을 때의 오류. 받았을 수도 있다 - 읽을거리의 '지난 알림 이후' 기준이 이것도 센다 */
export const UNKNOWN_DELIVERY = '보냈는지 알 수 없습니다';

/**
 * 멈춘 줄을 닫는다. 'sending'인 채 2분(재시작으로 끊긴 발송) - 받았는지 모르니 다시 보내지 않는다.
 * 'pending'인 채 5분 - 늦은 사건 알림은 보내지 않는다.
 */
export async function closeStale(d: Db = db): Promise<void> {
  await d.execute(
    `UPDATE notification SET status = 'failed', error = ?
      WHERE status = 'sending' AND created_at < CURRENT_TIMESTAMP - INTERVAL 2 MINUTE`,
    [UNKNOWN_DELIVERY],
  );
  await d.execute(
    `UPDATE notification SET status = 'failed', error = '늦어서 보내지 않았습니다'
      WHERE status = 'pending' AND created_at < CURRENT_TIMESTAMP - INTERVAL 5 MINUTE`,
  );
}

/** 90일 지난 기록을 지운다. 틱이 하루 한 번 */
export async function pruneNotifications(d: Db = db): Promise<void> {
  await d.execute(
    `DELETE FROM notification WHERE created_at < CURRENT_TIMESTAMP - INTERVAL 90 DAY LIMIT 1000`,
  );
}
