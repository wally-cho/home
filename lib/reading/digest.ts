import 'server-only';
import { db, BOOK_ID, type Db } from '../db';
import { visibleItems } from './read';
import { refreshFeeds, staleFeeds } from './fetch';
import { utcString } from './text';
import { UNKNOWN_DELIVERY } from '../notify/outbox';

/**
 * 읽을거리의 시각형 알림 `reading.digest`. 1분 틱이 그 사람의 예정 시각에 부른다.
 *
 * '새 글'은 요약에 **보이는 글**(lib/reading/read.ts의 visibleItems - 7일, 피드마다 하루 3건) 중 그 사람의
 * **지난 알림 이후**(보냈거나, 0개라 건너뛰었거나, 재시작으로 끊겨 받았는지 모르는 것 - 없으면 24시간 전)
 * 처음 본 것이다. 끊긴 것도 세는 이유: 받았을 수 있는데 다음 날 같은 글을 또 세면 안 된다. 막 구독한 피드의 옛 글
 * 30개가 한꺼번에 '새 글'이 되지 않게, 게시 시각도 그 기준에서 하루 넘게 앞서면 세지 않는다.
 */

/** 보내기 직전에 그 사람의 구독 중 때가 된 피드를 가져온다(화면을 열 때와 같은 함수) */
export async function prepareDigest(kakaoId: string, d: Db = db): Promise<void> {
  const stale = await staleFeeds(kakaoId, d);
  if (stale.length) await refreshFeeds(stale);
}

export type DigestMessage = { title: string; body: string; url: string };

/** 문구. 0개면 null - 보내지 않는다(빈 알림은 끄게 만든다) */
export async function buildDigest(
  kakaoId: string,
  now: Date,
  d: Db = db,
): Promise<DigestMessage | null> {
  const last = await d.queryOne<{ at: string | null }>(
    `SELECT DATE_FORMAT(MAX(created_at), '%Y-%m-%d %H:%i:%s') AS at FROM notification
      WHERE book_id = ? AND kakao_id = ? AND kind = 'reading.digest'
        AND (status IN ('sent', 'skipped') OR (status = 'failed' AND error = ?))`,
    [BOOK_ID, kakaoId, UNKNOWN_DELIVERY],
  );
  const since = last?.at ?? utcString(new Date(now.getTime() - 86_400_000));
  const dayBefore = utcString(new Date(new Date(`${since.replace(' ', 'T')}Z`).getTime() - 86_400_000));
  // 요약 목록과 같은 '보이는 글'(7일, 피드마다 하루 3건) 중에서 센다 - 요약에 보이는 것보다 크게 말하지 않는다.
  // UTC 문자열이라 사전 순 비교가 곧 시각 비교다
  const fresh = (await visibleItems(kakaoId, now, d)).filter(
    (i) => i.firstSeenAt > since && i.at > dayBefore,
  );
  const byFeed = new Map<string, number>();
  for (const i of fresh) byFeed.set(i.source, (byFeed.get(i.source) ?? 0) + 1);
  const counted = [...byFeed.entries()]
    .map(([name, n]) => ({ name, n }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'ko'));
  const total = fresh.length;
  if (total === 0) return null;
  const top = counted.slice(0, 2).map((r) => r.name);
  return {
    title: total >= 100 ? '새 글 99개 이상' : `새 글 ${total}개`,
    body: `${top.join(' · ')}${counted.length > 2 ? ' 외' : ''}`,
    url: '/reading',
  };
}
