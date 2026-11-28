import 'server-only';
import { sendNotification, WebPushError } from 'web-push';
import { db, BOOK_ID, type Db } from '../db';
import { isPushEndpoint } from '../validate';
import { sha256 } from '../reading/text';

/**
 * 웹 푸시 보내기. VAPID 키는 **런타임 환경변수**다(`VAPID_PUBLIC_KEY`·`VAPID_PRIVATE_KEY`·`VAPID_SUBJECT`).
 * `NEXT_PUBLIC_`를 쓰지 않는다 - 이미지는 SSM 없이 빌드되어 빌드 때 박히는 값은 비어 있다.
 * 키가 하나라도 없으면(로컬·CI·빌드) 아무것도 보내지 않는다.
 *
 * subject는 `https://` 주소나 `mailto:`다. 꺾쇠(`<mailto:...>`)나 공백이 있으면 Apple이 403
 * BadJwtToken으로 거절한다 - iOS만 조용히 실패한다.
 *
 * 발송은 **트랜잭션 밖에서만** 부른다(바깥 호출이 커넥션을 붙잡지 않게).
 */

export type Vapid = { publicKey: string; privateKey: string; subject: string };

export function vapid(env: Record<string, string | undefined> = process.env): Vapid | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  if (!/^(https:\/\/|mailto:)\S+$/.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

export type PushPayload = { title: string; body: string; url: string; tag: string };

export type SendResult = {
  /** 보내려 한 기기 수 */
  devices: number;
  /** 푸시 서버가 받은 기기 수(201) */
  sent: number;
  /** 죽어서 지운 구독 수(404·410) */
  gone: number;
  /** 하나도 못 보냈을 때 마지막 오류 */
  error: string | null;
};

type SubRow = { id: number; endpoint: string; p256dh: string; auth: string };

/**
 * 한 사람의 기기 전부에 보낸다. 404·410이면 그 구독에 gone_at을 적는다(되살릴 수 없는 값이다 -
 * 다시 오면 저장하지 않고 다시 구독하게 한다). 다른 오류는
 * 다시 보내지 않는다 - 타임아웃은 상대가 받았는지 모르므로 다시 보내면 중복이 될 수 있다.
 */
export async function sendToPerson(
  kakaoId: string,
  payload: PushPayload,
  opts: { ttl: number; topic?: string; /** 주면 그 기기 하나로만 */ endpoint?: string },
  d: Db = db,
): Promise<SendResult> {
  const keys = vapid();
  const subs = await d.query<SubRow>(
    `SELECT id, endpoint, p256dh, auth FROM push_subscription
      WHERE book_id = ? AND kakao_id = ? AND gone_at IS NULL
       ${opts.endpoint !== undefined ? 'AND endpoint_hash = ?' : ''}`,
    opts.endpoint !== undefined ? [BOOK_ID, kakaoId, sha256(opts.endpoint)] : [BOOK_ID, kakaoId],
  );
  const out: SendResult = { devices: subs.length, sent: 0, gone: 0, error: null };
  if (!keys) return { ...out, error: '알림 키가 없습니다' };
  const body = JSON.stringify(payload);
  for (const s of subs) {
    // 저장할 때 걸렀어도 보낼 때 한 번 더 본다 - 허용 목록 밖으로 POST하지 않는다
    if (!isPushEndpoint(s.endpoint)) {
      await d.execute(`DELETE FROM push_subscription WHERE id = ?`, [s.id]);
      out.gone++;
      continue;
    }
    try {
      await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
        vapidDetails: keys,
        TTL: opts.ttl,
        urgency: 'normal',
        ...(opts.topic ? { topic: opts.topic } : {}),
        timeout: 5000,
      });
      out.sent++;
      await d.execute(`UPDATE push_subscription SET last_ok_at = CURRENT_TIMESTAMP WHERE id = ?`, [s.id]);
    } catch (err) {
      const status = err instanceof WebPushError ? err.statusCode : (err as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) {
        // 지우지 않고 표시한다 - 지우면 브라우저가 쥔 죽은 구독을 앱을 열 때의 맞추기가 다시 살려낸다
        await d.execute(`UPDATE push_subscription SET gone_at = CURRENT_TIMESTAMP WHERE id = ?`, [s.id]);
        out.gone++;
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        out.error = (status ? `${status} ${msg}` : msg).slice(0, 300);
        console.warn(`[notify] 푸시 실패 (${status ?? '연결'})`, msg);
      }
    }
  }
  if (out.sent === 0 && !out.error) out.error = out.devices === 0 ? '받을 기기가 없습니다' : '구독이 만료됐습니다';
  return out;
}

/** 내 기기 수. endpoint를 주면 그 기기가 내 것으로 저장돼 있는가(0 또는 1) */
export async function deviceCount(kakaoId: string, endpoint?: string, d: Db = db): Promise<number> {
  const row = await d.queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM push_subscription WHERE book_id = ? AND kakao_id = ? AND gone_at IS NULL
       ${endpoint !== undefined ? 'AND endpoint_hash = ?' : ''}`,
    endpoint !== undefined ? [BOOK_ID, kakaoId, sha256(endpoint)] : [BOOK_ID, kakaoId],
  );
  return Number(row?.n ?? 0);
}
