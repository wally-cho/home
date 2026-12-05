import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { unwrap } from '@/lib/result';
import { transaction } from '@/lib/db';
import { enqueueEntryNotice, entryNoticeBody } from '@/lib/writes';
import { describeDb, idOf, one, q } from './helpers';

/**
 * 생활비 기록 알림(`wallet.entry`). 상대가 켰을 때만, 새로 넣을 때만 상대 앞으로 아웃박스 줄이 생기고
 * 커밋 뒤에 나간다. 세션·재검증·after·web-push만 흉내 낸다. 결과는 DB를 직접 읽어 본다.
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

beforeEach(() => {
  vi.stubEnv('ALLOWED_KAKAO_IDS', '111,222');
  vi.stubEnv('VAPID_PUBLIC_KEY', 'BPublicKeyForTests');
  vi.stubEnv('VAPID_PRIVATE_KEY', 'privateKeyForTests');
  vi.stubEnv('VAPID_SUBJECT', 'https://home.example.test');
  m.currentUser.mockImplementation(async () => '111');
  m.send.mockReset();
  m.send.mockImplementation(async () => ({ statusCode: 201 }));
  m.afterTasks.length = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const as = (who: string) => m.currentUser.mockImplementation(async () => who);
const endpoint = (who: string) => `https://fcm.googleapis.com/fcm/send/device-${who}`;

async function member(who: string, name: string) {
  await q(`INSERT INTO member (book_id, kakao_id, name, hue, sort_order) VALUES (1, ?, ?, 0, 10)`, [
    who,
    name,
  ]);
}

/** 그 사람이 알림을 켜고 기기 하나를 가진 상태 */
async function entryOn(who: string, enabled = true) {
  await q(
    `INSERT INTO notify_pref (book_id, kakao_id, kind, enabled) VALUES (1, ?, 'wallet.entry', ?)`,
    [who, enabled ? 1 : 0],
  );
  await device(who);
}

async function device(who: string) {
  await q(
    `INSERT INTO push_subscription (book_id, kakao_id, endpoint, endpoint_hash, p256dh, auth)
     VALUES (1, ?, ?, SHA2(?, 256), ?, ?)`,
    [who, endpoint(who), endpoint(who), 'B'.repeat(87), 'a'.repeat(22)],
  );
}

async function input(over: Partial<Parameters<typeof A.addEntry>[0]> = {}) {
  return {
    amount: 8_500,
    categoryId: await idOf('category', '식비'),
    methodId: await idOf('method', '수협'),
    occurredOn: '2026-09-06',
    memo: '점심',
    ...over,
  };
}

const notifications = () =>
  q<{
    kakao_id: string;
    kind: string;
    status: string;
    title: string;
    body: string;
    url: string;
    dedupe_key: string;
  }>(`SELECT kakao_id, kind, status, title, body, url, dedupe_key FROM notification ORDER BY id`);

const runAfter = async () => {
  for (const t of m.afterTasks.splice(0)) await t();
};

describeDb('wallet.entry notice', () => {
  it('queues one line for the partner who turned it on and sends it after the response', async () => {
    await member('111', '가람');
    await entryOn('222');
    const { id } = unwrap(await A.addEntry(await input()));

    expect(await notifications()).toEqual([
      {
        kakao_id: '222',
        kind: 'wallet.entry',
        status: 'pending',
        title: '생활비 기록',
        body: '가람 · 식비 8,500원 · 점심 · 79.2만 남음',
        url: '/wallet/log?m=2026-09',
        dedupe_key: `wallet.entry:${id}:222`,
      },
    ]);
    expect(m.send).not.toHaveBeenCalled();
    expect(m.afterTasks).toHaveLength(1);
    await runAfter();

    expect((await notifications())[0].status).toBe('sent');
    expect(m.send).toHaveBeenCalledTimes(1);
    const [subscription, payload, opts] = m.send.mock.calls[0] as [
      { endpoint: string },
      string,
      { topic?: string },
    ];
    expect(subscription.endpoint).toBe(endpoint('222'));
    // 건마다 따로 뜬다 - 앞의 기록 알림을 갈아끼우지 않는다
    expect(JSON.parse(payload)).toMatchObject({
      title: '생활비 기록',
      tag: `wallet.entry:${id}:222`,
    });
    expect(opts.topic).toBeUndefined();
  });

  it('does not tell me about my own entry, and nobody gets it while it is off (the default)', async () => {
    await entryOn('111');
    await device('222');
    unwrap(await A.addEntry(await input()));
    expect(await notifications()).toEqual([]);

    await q(`UPDATE notify_pref SET enabled = 0 WHERE kakao_id = '111'`);
    as('222');
    unwrap(await A.addEntry(await input()));
    expect(await notifications()).toEqual([]);
    expect(m.afterTasks).toHaveLength(0);
  });

  it('follows the partner’s own toggle saved through the settings action', async () => {
    await device('222');
    as('222');
    unwrap(await A.saveNotifyPref('wallet.entry', { enabled: true, atMin: null, days: null }));
    as('111');
    unwrap(await A.addEntry(await input()));
    expect((await notifications()).map((n) => n.kakao_id)).toEqual(['222']);

    as('222');
    unwrap(await A.saveNotifyPref('wallet.entry', { enabled: false, atMin: null, days: null }));
    as('111');
    unwrap(await A.addEntry(await input()));
    expect(await notifications()).toHaveLength(1);
  });

  it('says nothing on edit, delete or undo-delete', async () => {
    await entryOn('222');
    const { id } = unwrap(await A.addEntry(await input()));
    await q(`DELETE FROM notification`);

    unwrap(await A.updateEntry({ ...(await input({ amount: 9_000 })), id }));
    unwrap(await A.deleteEntry(id));
    unwrap(await A.restoreEntry(id));
    expect(await notifications()).toEqual([]);
  });

  it('keeps one line per entry and person even if the same entry is queued again', async () => {
    await entryOn('222');
    const e = {
      amount: 4_000,
      categoryId: await idOf('category', '식비'),
      methodId: null,
      occurredOn: '2026-09-07',
      memo: null,
    };
    const first = await transaction((tx) => enqueueEntryNotice(tx, '111', 77, e));
    const again = await transaction((tx) => enqueueEntryNotice(tx, '111', 77, e));
    expect(first).toEqual([expect.any(Number)]);
    expect(again).toEqual([null]);
    expect((await notifications()).map((n) => n.dedupe_key)).toEqual(['wallet.entry:77:222']);
  });

  it('keeps the entry when the push fails, and shortens the category name and a long memo', async () => {
    await member('111', '가람');
    await entryOn('222');
    m.send.mockImplementation(async () => {
      throw Object.assign(new Error('push server down'), { statusCode: 500 });
    });
    const memo = '친구들이랑 저녁 먹고 2차로 카페까지 간 날';
    const { id } = unwrap(
      await A.addEntry(
        await input({ amount: 12_000, categoryId: await idOf('category', '카페·간식'), memo }),
      ),
    );
    await runAfter();

    expect(
      Number((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM entry WHERE id = ?`, [id])).n),
    ).toBe(1);
    const [n] = await notifications();
    expect(n.status).toBe('failed');
    expect(n.body).toBe('가람 · 카페 12,000원 · 친구들이랑 저녁 먹고 2차로… · 78.8만 남음');
  });

  it('rolls the notice back with the entry', async () => {
    await entryOn('222');
    const e = {
      amount: 4_000,
      categoryId: await idOf('category', '식비'),
      methodId: null,
      occurredOn: '2026-09-07',
      memo: null,
    };
    await expect(
      transaction(async (tx) => {
        await enqueueEntryNotice(tx, '111', 78, e);
        throw new Error('쓰기 실패');
      }),
    ).rejects.toThrow('쓰기 실패');
    expect(await notifications()).toEqual([]);
  });
});

describeDb('entryNoticeBody', () => {
  it('ends with the remaining budget in the same words as the summary, never cut off', () => {
    expect(entryNoticeBody('가람', '식비', 8500, null, -492_000)).toBe(
      '가람 · 식비 8,500원 · 49.2만 넘음',
    );
    const long = entryNoticeBody('가람', '식비', 8500, '가'.repeat(40), 184_000);
    expect(long.endsWith(' · 18.4만 남음')).toBe(true);
    expect([...long].length).toBeLessThanOrEqual(60);
  });
});
