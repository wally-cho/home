import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sendToPerson } from '@/lib/notify/push';
import { kstOf } from '@/lib/notify/due';
import { runTick } from '@/lib/notify/tick';
import { unwrap } from '@/lib/result';
import { describeDb, insert, one, q } from './helpers';

/**
 * 웹 푸시 실패 처리와 틱의 중복 막기를 진짜 MySQL로 본다. 푸시 서버에는 나가지 않는다(web-push를 흉내 낸다).
 * 기본 흐름은 tests/db/notify.test.ts에 있다.
 */

const m = vi.hoisted(() => ({
  currentUser: vi.fn(async (): Promise<string | null> => '111'),
  revalidatePath: vi.fn(),
  send: vi.fn(async (...args: unknown[]): Promise<unknown> => ({ statusCode: 201, args })),
}));

vi.mock('@/auth', () => ({ currentUser: m.currentUser, signOut: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath }));
vi.mock('web-push', () => {
  class WebPushError extends Error {
    constructor(
      message: string,
      public statusCode: number,
    ) {
      super(message);
    }
  }
  return { sendNotification: m.send, WebPushError };
});

const A = await import('@/lib/actions');
const { WebPushError } = (await import('web-push')) as unknown as {
  WebPushError: new (msg: string, status: number) => Error;
};

const VAPID = {
  VAPID_PUBLIC_KEY: 'BPublicKeyForTests',
  VAPID_PRIVATE_KEY: 'privateKeyForTests',
  VAPID_SUBJECT: 'https://home.example.test',
};

const PAYLOAD = { title: '새 글 2개', body: '토스 테크', url: '/reading', tag: 'reading.digest' };

beforeEach(() => {
  vi.stubEnv('ALLOWED_KAKAO_IDS', '111,222');
  for (const [k, v] of Object.entries(VAPID)) vi.stubEnv(k, v);
  m.send.mockReset();
  m.send.mockImplementation(async () => ({ statusCode: 201 }));
  m.currentUser.mockImplementation(async () => '111');
  m.revalidatePath.mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** 앱의 검증을 거치지 않고 기기를 넣는다(예전에 저장됐거나 허용 목록이 바뀐 경우를 흉내 낸다) */
async function device(who: string, endpoint: string): Promise<number> {
  return insert(
    `INSERT INTO push_subscription (book_id, kakao_id, endpoint, endpoint_hash, p256dh, auth)
     VALUES (1, ?, ?, SHA2(?, 256), ?, ?)`,
    [who, endpoint, endpoint, 'B'.repeat(87), 'a'.repeat(22)],
  );
}

/** 살아 있는 기기. 404·410은 줄을 지우지 않고 gone_at을 적는다(죽은 구독이 맞추기로 되살아나지 않게) */
const endpoints = async (who: string) =>
  (
    await q<{ endpoint: string }>(
      `SELECT endpoint FROM push_subscription WHERE kakao_id = ? AND gone_at IS NULL ORDER BY id`,
      [who],
    )
  ).map((r) => r.endpoint);

const FCM = (n: number) => `https://fcm.googleapis.com/fcm/send/device-${n}`;

describeDb('sendToPerson failures', () => {
  it('marks a device gone on 404 just like 410', async () => {
    await device('111', FCM(1));
    m.send.mockRejectedValueOnce(new WebPushError('not found', 404));
    const res = await sendToPerson('111', PAYLOAD, { ttl: 60 });
    expect(res).toEqual({ devices: 1, sent: 0, gone: 1, error: '구독이 만료됐습니다' });
    expect(await endpoints('111')).toEqual([]);
    expect(await q(`SELECT gone_at IS NOT NULL AS gone FROM push_subscription`)).toEqual([{ gone: 1 }]);
  });

  it('keeps the device on a 5xx and reports the status with the message', async () => {
    await device('111', FCM(1));
    m.send.mockRejectedValueOnce(new WebPushError('upstream down', 503));
    const res = await sendToPerson('111', PAYLOAD, { ttl: 60 });
    expect(res).toMatchObject({ devices: 1, sent: 0, gone: 0, error: '503 upstream down' });
    expect(await endpoints('111')).toEqual([FCM(1)]);
  });

  it('keeps the device on a connection error with no status, and does not retry', async () => {
    await device('111', FCM(1));
    m.send.mockRejectedValueOnce(new Error('socket hang up'));
    const res = await sendToPerson('111', PAYLOAD, { ttl: 60 });
    expect(res.error).toBe('socket hang up');
    expect(m.send).toHaveBeenCalledTimes(1);
    expect(await endpoints('111')).toEqual([FCM(1)]);
  });

  it('reads a statusCode from a plain error object too', async () => {
    await device('111', FCM(1));
    m.send.mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 410 }));
    const res = await sendToPerson('111', PAYLOAD, { ttl: 60 });
    expect(res.gone).toBe(1);
    expect(await endpoints('111')).toEqual([]);
  });

  it('never posts to an endpoint outside the push server allow-list and deletes it', async () => {
    await device('111', 'https://evil.example.com/push/1');
    await device('111', FCM(2));
    const res = await sendToPerson('111', PAYLOAD, { ttl: 60 });
    expect(res).toEqual({ devices: 2, sent: 1, gone: 1, error: null });
    expect(m.send).toHaveBeenCalledTimes(1);
    expect((m.send.mock.calls[0][0] as { endpoint: string }).endpoint).toBe(FCM(2));
    expect(await endpoints('111')).toEqual([FCM(2)]);
  });

  it('marks last_ok_at only on the device that accepted', async () => {
    const ok = await device('111', FCM(1));
    const bad = await device('111', FCM(2));
    m.send.mockImplementation(async (s: unknown) => {
      if ((s as { endpoint: string }).endpoint === FCM(2)) throw new WebPushError('busy', 429);
      return { statusCode: 201 };
    });
    const res = await sendToPerson('111', PAYLOAD, { ttl: 60 });
    expect(res).toMatchObject({ sent: 1, error: '429 busy' });
    const rows = await q<{ id: number; ok: number }>(
      `SELECT id, last_ok_at IS NOT NULL AS ok FROM push_subscription ORDER BY id`,
    );
    expect(rows.map((r) => [Number(r.id), Number(r.ok)])).toEqual([
      [ok, 1],
      [bad, 0],
    ]);
  });

  it('never sends to a device already marked gone and does not count it', async () => {
    const dead = await device('111', FCM(1));
    await device('111', FCM(2));
    await q(`UPDATE push_subscription SET gone_at = UTC_TIMESTAMP() WHERE id = ?`, [dead]);
    const res = await sendToPerson('111', PAYLOAD, { ttl: 60 });
    expect(res).toMatchObject({ devices: 1, sent: 1 });
    expect((m.send.mock.calls[0][0] as { endpoint: string }).endpoint).toBe(FCM(2));
    expect(await A.sendTestPush(FCM(1))).toEqual({ ok: false, error: '알림을 받을 기기가 없습니다' });
  });

  it('says there is no device to receive when the person has none', async () => {
    expect(await sendToPerson('222', PAYLOAD, { ttl: 60 })).toEqual({
      devices: 0,
      sent: 0,
      gone: 0,
      error: '받을 기기가 없습니다',
    });
  });

  it('sends nothing without keys', async () => {
    vi.stubEnv('VAPID_PRIVATE_KEY', '');
    await device('111', FCM(1));
    const res = await sendToPerson('111', PAYLOAD, { ttl: 60 });
    expect(res.error).toBe('알림 키가 없습니다');
    expect(m.send).not.toHaveBeenCalled();
  });
});

describeDb('single-device sends', () => {
  it('sends to one device of mine by endpoint and leaves the others alone', async () => {
    await device('111', FCM(1));
    await device('111', FCM(2));
    const res = await sendToPerson('111', PAYLOAD, { ttl: 60, endpoint: FCM(2) });
    expect(res).toMatchObject({ devices: 1, sent: 1 });
    expect(m.send).toHaveBeenCalledTimes(1);
    expect((m.send.mock.calls[0][0] as { endpoint: string }).endpoint).toBe(FCM(2));
  });

  it('never sends to another person’s device even when its endpoint is given', async () => {
    await device('111', FCM(1));
    const res = await sendToPerson('222', PAYLOAD, { ttl: 60, endpoint: FCM(1) });
    expect(res).toEqual({ devices: 0, sent: 0, gone: 0, error: '받을 기기가 없습니다' });
    expect(m.send).not.toHaveBeenCalled();
    expect(await endpoints('111')).toEqual([FCM(1)]);
  });

  it('refuses a test push for an endpoint that is not a string or too long', async () => {
    await device('111', FCM(1));
    expect(await A.sendTestPush(42 as unknown as string)).toEqual({ ok: false, error: '잘못된 구독입니다' });
    expect(await A.sendTestPush(`https://fcm.googleapis.com/${'x'.repeat(1100)}`)).toEqual({
      ok: false,
      error: '잘못된 구독입니다',
    });
    expect(m.send).not.toHaveBeenCalled();
  });

  it('says it could not send (not expired) when the push server fails with 5xx, and keeps the device', async () => {
    await device('111', FCM(1));
    m.send.mockRejectedValueOnce(new WebPushError('upstream down', 503));
    expect(await A.sendTestPush(FCM(1))).toEqual({ ok: false, error: '보내지 못했습니다' });
    expect(await endpoints('111')).toEqual([FCM(1)]);
  });

  it('does not revalidate any page for a test push or for turning a device off', async () => {
    await device('111', FCM(1));
    unwrap(await A.sendTestPush(FCM(1)));
    unwrap(await A.deletePushSubscription(FCM(1)));
    expect(m.revalidatePath).not.toHaveBeenCalled();
    expect(await endpoints('111')).toEqual([]);
  });

  it('turning a device off does not delete someone else’s device with the same endpoint', async () => {
    await device('222', FCM(5));
    unwrap(await A.deletePushSubscription(FCM(5)));
    expect(await endpoints('222')).toEqual([FCM(5)]);
  });
});

// ── 틱의 중복 막기 ─────────────────────────────────────────

async function dueDigest(who: string) {
  await q(`INSERT IGNORE INTO feed (book_id, slug, fetched_at) VALUES (1, 'toss', UTC_TIMESTAMP())`);
  const feedId = Number((await one<{ id: number }>(`SELECT id FROM feed WHERE slug = 'toss'`)).id);
  await q(
    `INSERT IGNORE INTO feed_item (feed_id, guid_hash, title, url, sort_at, first_seen_at)
     VALUES (?, SHA2('dup-1', 256), '나래가 볼 글', 'https://example.test/1', UTC_TIMESTAMP() - INTERVAL 1 HOUR, UTC_TIMESTAMP() - INTERVAL 1 HOUR)`,
    [feedId],
  );
  await q(`INSERT INTO feed_sub (book_id, kakao_id, feed_id) VALUES (1, ?, ?)`, [who, feedId]);
  const atMin = (kstOf(new Date()).min - 1 + 1440) % 1440;
  await q(
    `INSERT INTO notify_pref (book_id, kakao_id, kind, enabled, at_min, days) VALUES (1, ?, 'reading.digest', 1, ?, 127)`,
    [who, atMin],
  );
  await device(who, FCM(Number(who)));
}

describeDb('tick dedupe', () => {
  it('sends once when two containers tick at the same moment', async () => {
    await dueDigest('111');
    // 두 틱이 hasKey를 둘 다 통과하도록 보내기를 잠깐 붙잡는다
    m.send.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 50));
      return { statusCode: 201 };
    });
    const [a, b] = await Promise.all([runTick(), runTick()]);
    expect(a + b).toBe(1);
    expect(m.send).toHaveBeenCalledTimes(1);
    const rows = await q<{ status: string }>(`SELECT status FROM notification`);
    expect(rows.map((r) => r.status)).toEqual(['sent']);
  });

  it('does not resend a digest that failed earlier the same day', async () => {
    await dueDigest('111');
    m.send.mockRejectedValueOnce(new WebPushError('upstream down', 503));
    expect(await runTick()).toBe(0);
    expect(await runTick()).toBe(0);
    expect(m.send).toHaveBeenCalledTimes(1);
    const rows = await q<{ status: string; error: string }>(`SELECT status, error FROM notification`);
    expect(rows).toEqual([{ status: 'failed', error: '503 upstream down' }]);
    expect(await endpoints('111')).toEqual([FCM(111)]);
  });
});
