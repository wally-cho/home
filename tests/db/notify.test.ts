import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { unwrap } from '@/lib/result';
import { getNotifyState } from '@/lib/notify/state';
import { kstOf } from '@/lib/notify/due';
import { claim, closeStale, dispatchPending, enqueue } from '@/lib/notify/outbox';
import { runTick } from '@/lib/notify/tick';
import { transaction } from '@/lib/db';
import { describeDb, insert, one, q } from './helpers';

/**
 * 알림. 세션·재검증·web-push만 흉내 낸다(푸시 서버에 나가지 않는다). 결과는 DB를 직접 읽어 본다.
 * 틱은 실제 시계로 돈다 - 예정 시각을 지금 KST 분에 맞춰 깐다(DB의 CURRENT_TIMESTAMP와 같은 시계).
 */

const m = vi.hoisted(() => ({
  currentUser: vi.fn(async (): Promise<string | null> => '111'),
  revalidatePath: vi.fn(),
  send: vi.fn(async (...args: unknown[]): Promise<unknown> => ({ statusCode: 201, args })),
  afterTasks: [] as (() => Promise<void>)[],
}));

vi.mock('@/auth', () => ({ currentUser: m.currentUser, signOut: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath }));
vi.mock('next/server', () => ({ after: (fn: () => Promise<void>) => m.afterTasks.push(fn) }));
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
const { dispatchAfter } = await import('@/lib/notify/after');
const { WebPushError } = (await import('web-push')) as unknown as {
  WebPushError: new (msg: string, status: number) => Error;
};

const VAPID = {
  VAPID_PUBLIC_KEY: 'BPublicKeyForTests',
  VAPID_PRIVATE_KEY: 'privateKeyForTests',
  VAPID_SUBJECT: 'https://home.example.test',
};

function withKeys() {
  for (const [k, v] of Object.entries(VAPID)) vi.stubEnv(k, v);
}

beforeEach(() => {
  vi.stubEnv('ALLOWED_KAKAO_IDS', '111,222');
  for (const k of Object.keys(VAPID)) vi.stubEnv(k, '');
  m.currentUser.mockImplementation(async () => '111');
  m.send.mockReset();
  m.send.mockImplementation(async () => ({ statusCode: 201 }));
  m.revalidatePath.mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const as = (who: string) => m.currentUser.mockImplementation(async () => who);

const sub = (n: number, host = 'fcm.googleapis.com') => ({
  endpoint: `https://${host}/fcm/send/device-${n}`,
  keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
});

/** 살아 있는 기기(gone_at 없음) */
const devices = (who: string) =>
  q<{ endpoint: string }>(
    `SELECT endpoint FROM push_subscription WHERE kakao_id = ? AND gone_at IS NULL ORDER BY id`,
    [who],
  );

// ── 기기 구독 ───────────────────────────────────────────────

describeDb('push subscriptions', () => {
  it('does not revalidate on the every-open re-sync', async () => {
    expect(unwrap(await A.savePushSubscription(sub(1)))).toEqual({ resubscribe: false });
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it('marks a 410 device gone and refuses to resurrect it on the next re-sync', async () => {
    withKeys();
    unwrap(await A.savePushSubscription(sub(1)));
    m.send.mockImplementation(async () => {
      throw new WebPushError('gone', 410);
    });
    expect(await A.sendTestPush()).toMatchObject({ ok: false });
    expect(await one(`SELECT gone_at IS NOT NULL AS gone FROM push_subscription`)).toEqual({ gone: 1 });
    // 브라우저가 죽은 구독을 그대로 돌려줘도 되살리지 않는다
    expect(unwrap(await A.savePushSubscription(sub(1)))).toEqual({ resubscribe: true });
    expect(await devices('111')).toEqual([]);
    expect((await getNotifyState('111')).devices).toBe(0);
    // 새로 구독하면(새 endpoint) 받는다
    expect(unwrap(await A.savePushSubscription(sub(9)))).toEqual({ resubscribe: false });
    expect((await devices('111')).map((d) => d.endpoint)).toEqual([sub(9).endpoint]);
  });

  it('saves a device and replaces it (person included) when the same endpoint comes again', async () => {
    unwrap(await A.savePushSubscription(sub(1), '아이폰'));
    unwrap(await A.savePushSubscription(sub(1)));
    expect(await one(`SELECT kakao_id, label, p256dh FROM push_subscription`)).toEqual({
      kakao_id: '111',
      label: '아이폰',
      p256dh: 'B'.repeat(87),
    });
    // 한 기기를 상대가 쓰면 사람이 바뀐다
    as('222');
    unwrap(await A.savePushSubscription({ ...sub(1), keys: { p256dh: 'C'.repeat(87), auth: 'b'.repeat(22) } }));
    expect(await one(`SELECT kakao_id, p256dh, COUNT(*) OVER () AS n FROM push_subscription`)).toEqual({
      kakao_id: '222',
      p256dh: 'C'.repeat(87),
      n: 1,
    });
  });

  it('refuses endpoints outside the push server allow-list', async () => {
    expect(await A.savePushSubscription(sub(1, 'evil.example.test'))).toEqual({
      ok: false,
      error: '지원하지 않는 알림 서버입니다',
    });
    expect(await A.savePushSubscription(sub(1, '169.254.169.254'))).toMatchObject({ ok: false });
    expect(await devices('111')).toEqual([]);
  });

  it('deletes only my own device', async () => {
    unwrap(await A.savePushSubscription(sub(1)));
    as('222');
    unwrap(await A.deletePushSubscription(sub(1).endpoint));
    expect(await devices('111')).toHaveLength(1);
    as('111');
    unwrap(await A.deletePushSubscription(sub(1).endpoint));
    expect(await devices('111')).toEqual([]);
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });
});

// ── 설정 ────────────────────────────────────────────────────

describeDb('notify prefs and state', () => {
  it('reads defaults, then my saved row, and says it cannot send without keys', async () => {
    const before = await getNotifyState('111');
    expect(before).toEqual({
      canSend: false,
      publicKey: null,
      devices: 0,
      prefs: [
        { key: 'reading.digest', area: 'reading', label: '기사 볼 시간', type: 'daily', enabled: false, atMin: 480, days: 127 },
        { key: 'wallet.entry', area: 'wallet', label: '생활비 기록', type: 'event', enabled: false, atMin: null, days: null },
        { key: 'schedule.new', area: 'schedule', label: '새 일정', type: 'event', enabled: false, atMin: null, days: null },
      ],
    });
    unwrap(await A.saveNotifyPref('reading.digest', { enabled: true, atMin: 1320, days: 127 }));
    unwrap(await A.savePushSubscription(sub(1)));
    withKeys();
    const after = await getNotifyState('111');
    expect(after).toMatchObject({ canSend: true, publicKey: VAPID.VAPID_PUBLIC_KEY, devices: 1 });
    expect(after.prefs[0]).toMatchObject({ enabled: true, atMin: 1320, days: 127 });
    // 상대의 설정은 기본값 그대로
    expect((await getNotifyState('222')).prefs[0]).toMatchObject({ enabled: false, atMin: 480 });
    expect(m.revalidatePath.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['/settings', '/']));
  });

  it('refuses unknown kinds and out-of-range values', async () => {
    expect(await A.saveNotifyPref('wallet.party', { enabled: true, atMin: 1, days: 1 })).toEqual({
      ok: false,
      error: '잘못된 알림입니다',
    });
    expect(await A.saveNotifyPref('reading.digest', { enabled: true, atMin: 1440, days: 1 })).toEqual({
      ok: false,
      error: '잘못된 시각입니다',
    });
    expect(Number((await one(`SELECT COUNT(*) AS n FROM notify_pref`)).n)).toBe(0);
  });
});

// ── 테스트 알림 ─────────────────────────────────────────────

describeDb('test push', () => {
  it('sends to this one device only when the endpoint is given, and not to someone else’s', async () => {
    withKeys();
    unwrap(await A.savePushSubscription(sub(1)));
    unwrap(await A.savePushSubscription(sub(2)));
    expect(unwrap(await A.sendTestPush(sub(2).endpoint))).toEqual({ sent: 1 });
    expect(m.send).toHaveBeenCalledTimes(1);
    expect((m.send.mock.calls[0][0] as { endpoint: string }).endpoint).toBe(sub(2).endpoint);
    as('222');
    expect(await A.sendTestPush(sub(2).endpoint)).toEqual({ ok: false, error: '알림을 받을 기기가 없습니다' });
    as('111');
    m.send.mockImplementation(async () => {
      throw new WebPushError('gone', 410);
    });
    expect(await A.sendTestPush(sub(1).endpoint)).toEqual({
      ok: false,
      error: '구독이 만료됐습니다. 알림을 다시 켜 주세요',
    });
    expect((await devices('111')).map((d) => d.endpoint)).toEqual([sub(2).endpoint]);
  });

  it('says why it cannot send: no keys, then no device', async () => {
    expect(await A.sendTestPush()).toEqual({ ok: false, error: '이 서버에서는 알림을 보낼 수 없습니다' });
    withKeys();
    expect(await A.sendTestPush()).toEqual({ ok: false, error: '알림을 받을 기기가 없습니다' });
    expect(m.send).not.toHaveBeenCalled();
  });

  it('sends to every device of mine with the VAPID keys, and drops a device the push server calls gone', async () => {
    withKeys();
    unwrap(await A.savePushSubscription(sub(1)));
    unwrap(await A.savePushSubscription(sub(2)));
    m.send.mockImplementation(async (s: unknown) => {
      if ((s as { endpoint: string }).endpoint.endsWith('device-2')) throw new WebPushError('gone', 410);
      return { statusCode: 201 };
    });
    expect(unwrap(await A.sendTestPush())).toEqual({ sent: 1 });
    const [, payload, opts] = m.send.mock.calls[0] as [unknown, string, Record<string, unknown>];
    expect(JSON.parse(payload)).toEqual({ title: '테스트 알림', body: '알림이 잘 도착했습니다', url: '/settings', tag: 'test' });
    expect(opts).toMatchObject({
      vapidDetails: { publicKey: VAPID.VAPID_PUBLIC_KEY, privateKey: VAPID.VAPID_PRIVATE_KEY, subject: VAPID.VAPID_SUBJECT },
      TTL: 60,
      urgency: 'normal',
    });
    expect((await devices('111')).map((d) => d.endpoint)).toEqual([sub(1).endpoint]);
    expect(Number((await one(`SELECT COUNT(*) AS n FROM notification`)).n)).toBe(0);
  });
});

// ── 1분 틱 ──────────────────────────────────────────────────

/** 지금 KST 분에서 `minutesAgo`분 전을 예정 시각으로 */
function slotMinutesAgo(minutesAgo: number): number {
  return (kstOf(new Date()).min - minutesAgo + 1440) % 1440;
}

async function feedWithItems(slug: string, titles: string[], seenHoursAgo = 1): Promise<number> {
  await q(`INSERT IGNORE INTO feed (book_id, slug, fetched_at) VALUES (1, ?, UTC_TIMESTAMP())`, [slug]);
  const feedId = Number((await one<{ id: number }>(`SELECT id FROM feed WHERE slug = ?`, [slug])).id);
  for (const t of titles) {
    await insert(
      `INSERT INTO feed_item (feed_id, guid_hash, title, url, sort_at, first_seen_at)
       VALUES (?, SHA2(?, 256), ?, 'https://example.test/x', UTC_TIMESTAMP() - INTERVAL ? HOUR, UTC_TIMESTAMP() - INTERVAL ? HOUR)`,
      [feedId, `${slug}${t}`, t, seenHoursAgo, seenHoursAgo],
    );
  }
  return feedId;
}

async function subscribe(who: string, slug: string) {
  const feedId = Number((await one<{ id: number }>(`SELECT id FROM feed WHERE slug = ?`, [slug])).id);
  await q(`INSERT INTO feed_sub (book_id, kakao_id, feed_id) VALUES (1, ?, ?)`, [who, feedId]);
}

async function digestOn(who: string, atMin: number, days = 127) {
  await q(
    `INSERT INTO notify_pref (book_id, kakao_id, kind, enabled, at_min, days) VALUES (1, ?, 'reading.digest', 1, ?, ?)`,
    [who, atMin, days],
  );
  await q(
    `INSERT INTO push_subscription (book_id, kakao_id, endpoint, endpoint_hash, p256dh, auth)
     VALUES (1, ?, ?, SHA2(?, 256), ?, ?)`,
    [who, sub(Number(who)).endpoint, sub(Number(who)).endpoint, 'B'.repeat(87), 'a'.repeat(22)],
  );
}

const notifications = () =>
  q<{ kakao_id: string; status: string; title: string; body: string; dedupe_key: string }>(
    `SELECT kakao_id, status, title, body, dedupe_key FROM notification ORDER BY id`,
  );

describeDb('minute tick', () => {
  it('does nothing without VAPID keys', async () => {
    await feedWithItems('toss', ['글']);
    await subscribe('111', 'toss');
    await digestOn('111', slotMinutesAgo(1));
    expect(await runTick()).toBe(0);
    expect(await notifications()).toEqual([]);
  });

  it('sends the digest once inside the window with counts and top feed names', async () => {
    withKeys();
    await feedWithItems('toss', ['토스1', '토스2', '토스3']);
    await feedWithItems('geeknews', ['긱1', '긱2']);
    await feedWithItems('pxd', ['pxd1']);
    await feedWithItems('kakao', ['구독 안 한 글']);
    for (const s of ['toss', 'geeknews', 'pxd']) await subscribe('111', s);
    await digestOn('111', slotMinutesAgo(5));

    expect(await runTick()).toBe(1);
    const today = kstOf(new Date(Date.now() - 5 * 60_000)).ymd;
    expect(await notifications()).toEqual([
      { kakao_id: '111', status: 'sent', title: '새 글 6개', body: '토스 테크 · GeekNews 외', dedupe_key: `reading.digest:111:${today}` },
    ]);
    const [subArg, payload, opts] = m.send.mock.calls[0] as [{ endpoint: string }, string, Record<string, unknown>];
    expect(subArg.endpoint).toBe(sub(111).endpoint);
    expect(JSON.parse(payload)).toEqual({ title: '새 글 6개', body: '토스 테크 · GeekNews 외', url: '/reading', tag: 'reading.digest' });
    expect(opts).toMatchObject({ TTL: 14400, topic: 'reading-digest' });

    // 다음 틱(같은 날)은 다시 보내지 않는다
    expect(await runTick()).toBe(0);
    expect(m.send).toHaveBeenCalledTimes(1);
  });

  it('skips once the 30-minute catch-up window has passed, and on days not picked', async () => {
    withKeys();
    await feedWithItems('toss', ['글']);
    await subscribe('111', 'toss');
    await digestOn('111', slotMinutesAgo(31));
    await subscribe('222', 'toss');
    const todayDow = kstOf(new Date()).dow;
    await digestOn('222', slotMinutesAgo(1), 127 & ~(1 << todayDow));
    expect(await runTick()).toBe(0);
    expect(await notifications()).toEqual([]);
  });

  it('records a skip and sends nothing when there are no new items', async () => {
    withKeys();
    await feedWithItems('toss', ['이틀 전 글'], 48);
    await subscribe('111', 'toss');
    await digestOn('111', slotMinutesAgo(1));
    expect(await runTick()).toBe(0);
    expect((await notifications()).map((n) => n.status)).toEqual(['skipped']);
    expect(m.send).not.toHaveBeenCalled();
  });

  it('counts a send cut off by a restart as delivered for the next digest', async () => {
    withKeys();
    await feedWithItems('toss', ['끊긴 알림 뒤 글'], 2);
    await feedWithItems('pxd', ['끊긴 알림에 들었을 글'], 20);
    await subscribe('111', 'toss');
    await subscribe('111', 'pxd');
    await digestOn('111', slotMinutesAgo(1));
    await q(
      `INSERT INTO notification (book_id, kakao_id, kind, dedupe_key, title, body, url, status, created_at)
       VALUES (1, '111', 'reading.digest', 'reading.digest:111:yesterday', '새 글 1개', 'pxd story', '/reading', 'sending',
               UTC_TIMESTAMP() - INTERVAL 10 HOUR)`,
    );
    expect(await runTick()).toBe(1);
    expect((await q(`SELECT status, error FROM notification WHERE dedupe_key LIKE '%yesterday'`))[0]).toEqual({
      status: 'failed',
      error: '보냈는지 알 수 없습니다',
    });
    expect((await notifications()).at(-1)).toMatchObject({ title: '새 글 1개', body: '토스 테크' });
  });

  it('counts only items first seen after the last digest', async () => {
    withKeys();
    await feedWithItems('toss', ['어제 보낸 뒤 글'], 2);
    await feedWithItems('pxd', ['어제 이미 알린 글'], 20);
    await subscribe('111', 'toss');
    await subscribe('111', 'pxd');
    await digestOn('111', slotMinutesAgo(1));
    await q(
      `INSERT INTO notification (book_id, kakao_id, kind, dedupe_key, title, body, url, status, created_at)
       VALUES (1, '111', 'reading.digest', 'reading.digest:111:yesterday', '새 글 1개', 'pxd story', '/reading', 'sent',
               UTC_TIMESTAMP() - INTERVAL 10 HOUR)`,
    );
    expect(await runTick()).toBe(1);
    expect((await notifications()).at(-1)).toMatchObject({ title: '새 글 1개', body: '토스 테크' });
  });

  it('does not even record for someone with no device', async () => {
    withKeys();
    await feedWithItems('toss', ['글']);
    await subscribe('111', 'toss');
    await digestOn('111', slotMinutesAgo(1));
    await q(`DELETE FROM push_subscription`);
    expect(await runTick()).toBe(0);
    expect(await notifications()).toEqual([]);
  });

  it('fetches the subscriber’s stale feeds right before counting', async () => {
    withKeys();
    await feedWithItems('kakao', []);
    await q(`UPDATE feed SET fetched_at = NULL WHERE slug = 'kakao'`);
    await subscribe('111', 'kakao');
    await digestOn('111', slotMinutesAgo(1));
    const body = `<rss version="2.0"><channel><title>t</title><item><title>방금 가져온 글</title><link>https://tech.kakao.com/p/9</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
    const f = vi.fn(async () => new Response(body));
    vi.stubGlobal('fetch', f);
    expect(await runTick()).toBe(1);
    expect(f).toHaveBeenCalledTimes(1);
    expect((await notifications())[0]).toMatchObject({ title: '새 글 1개', body: '카카오 tech' });
  });

  it('marks the digest failed and deletes the device when the push server says 410', async () => {
    withKeys();
    await feedWithItems('toss', ['글']);
    await subscribe('111', 'toss');
    await digestOn('111', slotMinutesAgo(1));
    m.send.mockImplementation(async () => {
      throw new WebPushError('expired', 410);
    });
    expect(await runTick()).toBe(0);
    expect((await notifications())[0].status).toBe('failed');
    expect(await devices('111')).toEqual([]);
  });
});

describeDb('outbox', () => {
  const msg = (key: string) => ({ kakaoId: '111', kind: 'reading.digest', dedupeKey: key, title: 't', body: 'b', url: '/reading' });

  it('claims a key only once', async () => {
    expect(await claim(msg('k1'))).toEqual(expect.any(Number));
    expect(await claim(msg('k1'))).toBeNull();
  });

  it('closes a send stuck for 2 minutes without resending, and drops pending older than 5 minutes', async () => {
    withKeys();
    await q(
      `INSERT INTO notification (book_id, kakao_id, kind, dedupe_key, title, body, url, status, created_at) VALUES
        (1, '111', 'reading.digest', 'stuck', 't', 'b', '/reading', 'sending', UTC_TIMESTAMP() - INTERVAL 3 MINUTE),
        (1, '111', 'reading.digest', 'late',  't', 'b', '/reading', 'pending', UTC_TIMESTAMP() - INTERVAL 6 MINUTE),
        (1, '111', 'reading.digest', 'fresh', 't', 'b', '/reading', 'sending', UTC_TIMESTAMP())`,
    );
    await closeStale();
    expect(await q(`SELECT dedupe_key, status FROM notification ORDER BY id`)).toEqual([
      { dedupe_key: 'stuck', status: 'failed' },
      { dedupe_key: 'late', status: 'failed' },
      { dedupe_key: 'fresh', status: 'sending' },
    ]);
    expect(m.send).not.toHaveBeenCalled();
  });

  it('enqueues inside a transaction (rolled back with it) and dispatches pending after commit', async () => {
    withKeys();
    await digestOn('111', 0);
    await expect(
      transaction(async (tx) => {
        await enqueue(tx, msg('rolled-back'));
        throw new Error('쓰기 실패');
      }),
    ).rejects.toThrow('쓰기 실패');
    expect(await notifications()).toEqual([]);

    const id = await transaction((tx) => enqueue(tx, msg('event-1')));
    expect(await dispatchPending([id!])).toBe(1);
    expect(await dispatchPending([id!])).toBe(0);
    expect((await notifications())[0]).toMatchObject({ dedupe_key: 'event-1', status: 'sent' });
    expect(m.send).toHaveBeenCalledTimes(1);
  });

  it('dispatchAfter sends after the response, skipping nulls and doing nothing without keys', async () => {
    m.afterTasks.length = 0;
    await digestOn('111', 0);
    const id = await transaction((tx) => enqueue(tx, msg('event-2')));
    dispatchAfter([id, null]);
    expect(m.afterTasks).toHaveLength(0); // 키가 없다
    withKeys();
    dispatchAfter([null]);
    expect(m.afterTasks).toHaveLength(0);
    dispatchAfter([id, null]);
    expect(m.afterTasks).toHaveLength(1);
    expect(m.send).not.toHaveBeenCalled();
    await m.afterTasks[0]();
    expect((await notifications())[0]).toMatchObject({ dedupe_key: 'event-2', status: 'sent' });
  });
});

describeDb('constraints from 023-029', () => {
  const rejects = (sql: string, params: unknown[] = []) => expect(q(sql, params)).rejects.toMatchObject({ errno: 3819 });

  it('guards slugs, item urls, push endpoints, pref ranges and notification status/url', async () => {
    await rejects(`INSERT INTO feed (book_id, slug) VALUES (1, 'Bad Slug')`);
    const feedId = await insert(`INSERT INTO feed (book_id, slug) VALUES (1, 'ok-slug')`);
    await rejects(
      `INSERT INTO feed_item (feed_id, guid_hash, title, url, sort_at) VALUES (?, SHA2('x', 256), 't', 'javascript:alert(1)', UTC_TIMESTAMP())`,
      [feedId],
    );
    await rejects(
      `INSERT INTO feed_item (feed_id, guid_hash, title, url, sort_at) VALUES (?, SHA2('y', 256), '  ', 'https://a.test/', UTC_TIMESTAMP())`,
      [feedId],
    );
    await rejects(
      `INSERT INTO push_subscription (book_id, kakao_id, endpoint, endpoint_hash, p256dh, auth) VALUES (1, '111', 'http://x', SHA2('x', 256), 'p', 'a')`,
    );
    await rejects(`INSERT INTO notify_pref (book_id, kakao_id, kind, enabled, at_min, days) VALUES (1, '111', 'k', 1, 1440, 1)`);
    await rejects(`INSERT INTO notify_pref (book_id, kakao_id, kind, enabled, at_min, days) VALUES (1, '111', 'k', 1, 0, 0)`);
    await rejects(
      `INSERT INTO notification (book_id, kakao_id, kind, dedupe_key, title, body, url, status) VALUES (1, '111', 'k', 'a', 't', 'b', '/x', 'lost')`,
    );
    await rejects(
      `INSERT INTO notification (book_id, kakao_id, kind, dedupe_key, title, body, url, status) VALUES (1, '111', 'k', 'b', 't', 'b', '//evil.test', 'sent')`,
    );
  });
});
