import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { today } from '@/lib/month';
import { describeDb, insert, one, q } from './helpers';

/**
 * 새 일정 알림(`schedule.new`)과 틱의 정시 동기화(lib/calendar.ts). 네이버 소스로 돌린다 - 가져오기는
 * fetchEvents를 흉내 내고, 세션·after·web-push도 흉내 낸다. 결과는 DB를 직접 읽어 본다.
 */

const m = vi.hoisted(() => ({
  fetchEvents: vi.fn(),
  send: vi.fn(async (...args: unknown[]): Promise<unknown> => ({ statusCode: 201, args })),
  afterTasks: [] as (() => Promise<void>)[],
}));

vi.mock('@/lib/caldav', () => ({ fetchEvents: m.fetchEvents }));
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

const C = await import('@/lib/calendar');

beforeEach(() => {
  vi.stubEnv('ALLOWED_KAKAO_IDS', '111,222');
  vi.stubEnv('VAPID_PUBLIC_KEY', 'BPublicKeyForTests');
  vi.stubEnv('VAPID_PRIVATE_KEY', 'privateKeyForTests');
  vi.stubEnv('VAPID_SUBJECT', 'https://home.example.test');
  m.fetchEvents.mockReset();
  m.send.mockClear();
  m.afterTasks.length = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const YEAR = today().ymd.slice(0, 4);

/** 오늘(KST)에서 n일 뒤의 'YYYY-MM-DD' */
function day(n: number): string {
  const [y, mo, d] = today().ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d + n));
  return t.toISOString().slice(0, 10);
}

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
/** 알림 본문의 날짜 모양 `12/20 (토)` */
function label(ymd: string): string {
  const [y, mo, d] = ymd.split('-').map(Number);
  return `${mo}/${d} (${DOW[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]})`;
}

const ev = (uid: string, starts_on: string, starts_at: string | null = null, title = uid) => ({
  uid,
  title,
  starts_on,
  ends_on: starts_on,
  starts_at,
  ends_at: null,
  location: null,
});

/** 소스가 이번에 돌려줄 일정 */
const serve = (...events: ReturnType<typeof ev>[]) =>
  m.fetchEvents.mockResolvedValue({ events, unexpanded: 0 });

async function members() {
  await q(
    `INSERT INTO member (book_id, kakao_id, name, hue, sort_order) VALUES (1, '111', '가람', 0, 10), (1, '222', '나래', 1, 20)`,
  );
}

/** 나래(222)의 네이버 소스 */
async function source(over: { owner?: string; kakaoId?: string | null } = {}) {
  return insert(
    `INSERT INTO calendar_source (owner, kakao_id, provider, account, credential, color, sort_order)
     VALUES (?, ?, 'naver', ?, '{"id":"x","password":"y"}', '#2a5ba0', 0)`,
    [over.owner ?? '나래', over.kakaoId === undefined ? '222' : over.kakaoId, `${Math.random()}`],
  );
}

async function on(who: string) {
  await q(`INSERT INTO notify_pref (book_id, kakao_id, kind, enabled) VALUES (1, ?, 'schedule.new', 1)`, [who]);
  const endpoint = `https://fcm.googleapis.com/fcm/send/device-${who}`;
  await q(
    `INSERT INTO push_subscription (book_id, kakao_id, endpoint, endpoint_hash, p256dh, auth)
     VALUES (1, ?, ?, SHA2(?, 256), ?, ?)`,
    [who, endpoint, endpoint, 'B'.repeat(87), 'a'.repeat(22)],
  );
}

const sources = () => C.getSources();
const notifications = () =>
  q<{ kakao_id: string; kind: string; status: string; title: string; body: string; url: string; dedupe_key: string }>(
    `SELECT kakao_id, kind, status, title, body, url, dedupe_key FROM notification ORDER BY id`,
  );

describeDb('schedule.new notice', () => {
  it('stays quiet on the first sync, then tells the partner (not the owner) about one new event', async () => {
    await members();
    await source();
    await on('111');
    await on('222');
    serve(ev('old', day(3)));
    await C.syncAll(await sources(), YEAR);
    expect(await notifications()).toEqual([]);

    serve(ev('old', day(3)), ev('new', day(5), '14:00:00', '병원'));
    const ids = await C.syncAll(await sources(), YEAR);
    expect(ids).toHaveLength(1);
    const [n] = await notifications();
    expect(n).toMatchObject({
      kakao_id: '111',
      kind: 'schedule.new',
      status: 'pending',
      title: '나래 새 일정',
      body: `${label(day(5))} 14:00 병원`,
      url: `/schedule?m=${day(5).slice(0, 7)}`,
    });
    expect(n.dedupe_key).toMatch(/^schedule\.new:111:at\d+$/);

    // 화면 경로는 응답 뒤에 보낸다
    expect(m.afterTasks).toHaveLength(1);
    await m.afterTasks[0]();
    expect((await notifications())[0].status).toBe('sent');
    expect((m.send.mock.calls[0][0] as { endpoint: string }).endpoint).toContain('device-111');
  });

  it('sends one notice per person for many new events: the nearest, plus how many more, skipping past ones', async () => {
    await members();
    await source();
    await on('111');
    serve();
    await C.syncAll(await sources(), YEAR);

    serve(ev('a', day(9), '10:00:00', '회식'), ev('b', day(2), null, '김장'), ev('c', day(2), '09:00:00', '치과'), ev('p', day(-1)));
    await C.syncAll(await sources(), YEAR);
    expect((await notifications()).map((n) => n.body)).toEqual([`${label(day(2))} 종일 김장 외 2건`]);
  });

  it('says nothing when the year window changed, when it is off, or when nothing is new', async () => {
    await members();
    const s = await source();
    serve(ev('a', day(1)));
    await C.syncAll(await sources(), YEAR);

    // 꺼져 있다(기본값)
    serve(ev('a', day(1)), ev('b', day(2)));
    await C.syncAll(await sources(), YEAR);
    expect(await notifications()).toEqual([]);

    await on('111');
    // 다른 해를 채웠던 소스 - 창 밖에서 들어온 것이다
    await q(`UPDATE calendar_source SET synced_year = ? WHERE id = ?`, [String(Number(YEAR) + 3), s]);
    serve(ev('a', day(1)), ev('b', day(2)), ev('c', day(3)));
    await C.syncAll(await sources(), YEAR);
    expect(await notifications()).toEqual([]);

    // 그대로다
    await C.syncAll(await sources(), YEAR);
    expect(await notifications()).toEqual([]);
    expect(m.afterTasks).toHaveLength(0);
  });

  it('finds the owner by name for sources connected before 030, and skips a source whose owner is unknown', async () => {
    await members();
    await source({ kakaoId: null });
    await source({ owner: '모르는사람', kakaoId: null });
    await on('111');
    await on('222');
    serve();
    await C.syncAll(await sources(), YEAR);

    serve(ev('x', day(4), '08:00:00', '출장'));
    await C.syncAll(await sources(), YEAR);
    const rows = await notifications();
    // 나래의 소스는 가람에게만, 주인을 모르는 소스는 아무에게도
    expect(rows.map((n) => [n.kakao_id, n.title])).toEqual([['111', '나래 새 일정']]);
    expect(rows[0].body).toBe(`${label(day(4))} 08:00 출장`);
  });

  it('records the owner when connecting: the member with that name, else whoever connected', async () => {
    await members();
    const { transaction } = await import('@/lib/db');
    const a = await transaction((tx) =>
      C.upsertSource(tx, { provider: 'naver', account: 'wife', owner: '나래', credential: 'c', by: '111' }),
    );
    const b = await transaction((tx) =>
      C.upsertSource(tx, { provider: 'google', account: 'me@x', owner: '규민', credential: 'c', by: '111' }),
    );
    expect(await one(`SELECT kakao_id FROM calendar_source WHERE id = ?`, [a])).toEqual({ kakao_id: '222' });
    expect(await one(`SELECT kakao_id FROM calendar_source WHERE id = ?`, [b])).toEqual({ kakao_id: '111' });
  });

  it('keeps the recorded owner when someone else reconnects, unless a member has the source’s name', async () => {
    await members();
    const { transaction } = await import('@/lib/db');
    const connect = (account: string, owner: string, by: string) =>
      transaction((tx) => C.upsertSource(tx, { provider: 'naver', account, owner, credential: 'c', by }));
    const a = await connect('wife', '나래 회사', '222');
    await connect('wife', '나래 회사', '111');
    expect(await one(`SELECT kakao_id FROM calendar_source WHERE id = ?`, [a])).toEqual({ kakao_id: '222' });

    // 이름이 맞는 구성원이 있으면 그 사람이 주인이다
    const b = await connect('mine', '가람', '222');
    await q(`UPDATE calendar_source SET kakao_id = '222' WHERE id = ?`, [b]);
    await connect('mine', '아무개', '222');
    expect(await one(`SELECT kakao_id FROM calendar_source WHERE id = ?`, [b])).toEqual({ kakao_id: '111' });
  });

  it('after a different year window, still announces new events in the years both windows cover', async () => {
    await members();
    await source();
    await on('111');
    const next = Number(YEAR) + 1;
    // 누가 다음 해를 봐서 다음 해부터 두 해를 채웠다(첫 동기화라 조용하다)
    serve(ev('x', `${next}-03-10`));
    await C.syncAll(await sources(), String(next));
    expect(await notifications()).toEqual([]);

    // 정각 틱이 이번 해로 되돌린다. 겹치는 해(다음 해)의 새 일정만 새것이다
    serve(ev('x', `${next}-03-10`), ev('y', `${next}-05-01`, null, '결혼식'), ev('z', `${YEAR}-12-31`));
    await C.syncAll(await sources(), YEAR);
    expect((await notifications()).map((n) => n.body)).toEqual([`${label(`${next}-05-01`)} 종일 결혼식`]);
  });

  it('syncs but queues nothing without VAPID keys', async () => {
    vi.stubEnv('VAPID_PUBLIC_KEY', '');
    await members();
    const s = await source();
    await on('111');
    serve(ev('a', day(1)));
    await C.syncAll(await sources(), YEAR);
    serve(ev('a', day(1)), ev('b', day(2)));
    expect(await C.syncAll(await sources(), YEAR)).toEqual([]);
    expect(await notifications()).toEqual([]);
    expect(await q(`SELECT uid FROM calendar_event WHERE source_id = ? ORDER BY uid`, [s])).toEqual([
      { uid: 'a' },
      { uid: 'b' },
    ]);
  });

  it('gives up on a Google server that never answers and records the error instead of hanging', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_, reject) => {
            const signal = init.signal as AbortSignal;
            signal.addEventListener('abort', () => reject(new Error('응답이 없습니다')));
          }),
      ),
    );
    const s = await insert(
      `INSERT INTO calendar_source (owner, kakao_id, provider, account, credential, color, sort_order)
       VALUES ('나래', '222', 'google', 'g@x', 'refresh-token', '#2a5ba0', 0)`,
    );
    expect(await C.syncAll(await sources(), YEAR)).toEqual([]);
    expect(timeout).toHaveBeenCalledWith(C.GOOGLE_TIMEOUT_MS);
    expect(await one(`SELECT sync_error FROM calendar_source WHERE id = ?`, [s])).toEqual({
      sync_error: '응답이 없습니다',
    });
    vi.unstubAllGlobals();
  });
});

describeDb('hourly sync on the tick', () => {
  it('syncs once per KST hour, skips sources already synced this hour, and lets the tick send', async () => {
    await members();
    const s = await source();
    await on('111');
    serve(ev('a', day(1)));
    await C.syncAll(await sources(), YEAR);
    await q(`UPDATE calendar_source SET synced_at = UTC_TIMESTAMP() - INTERVAL 2 HOUR WHERE id = ?`, [s]);
    m.fetchEvents.mockClear();

    vi.resetModules();
    const T = await import('@/lib/calendar');
    const now = new Date();
    serve(ev('a', day(1)), ev('b', day(6), '15:00:00', '미용실'));
    await T.syncCalendarsOnTick(now);
    await T.syncCalendarsOnTick(now);
    expect(m.fetchEvents).toHaveBeenCalledTimes(1);
    const slot = T.calendarSlot(now)!;
    expect((await notifications()).map((n) => [n.dedupe_key, n.status])).toEqual([
      [`schedule.new:111:tick${slot.key}`, 'pending'],
    ]);
    // 틱은 after를 쓰지 않는다 - 같은 틱의 dispatchPending이 보낸다
    expect(m.afterTasks).toHaveLength(0);

    // 재시작해도 이 시간에 이미 가져온 소스는 다시 가져오지 않는다
    vi.resetModules();
    const R = await import('@/lib/calendar');
    await R.syncCalendarsOnTick(now);
    expect(m.fetchEvents).toHaveBeenCalledTimes(1);

    // 다음 시간에는 다시 가져온다
    await R.syncCalendarsOnTick(new Date(slot.startMs + 60 * 60 * 1000 + 5_000));
    expect(m.fetchEvents).toHaveBeenCalledTimes(2);
  });
});
