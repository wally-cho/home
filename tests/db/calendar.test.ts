import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { describeDb, insert, one, q } from './helpers';

const m = vi.hoisted(() => ({ fetchEvents: vi.fn() }));
vi.mock('@/lib/caldav', () => ({ fetchEvents: m.fetchEvents }));

const C = await import('@/lib/calendar');

async function source(
  over: {
    owner?: string;
    provider?: 'google' | 'naver';
    account?: string;
    credential?: string | null;
    archived?: boolean;
  } = {},
) {
  return insert(
    `INSERT INTO calendar_source (owner, provider, account, credential, color, sort_order, archived_at)
     VALUES (?, ?, ?, ?, '#5b8def', 0, ${over.archived ? 'NOW()' : 'NULL'})`,
    [
      over.owner ?? '규민',
      over.provider ?? 'google',
      over.account ?? `${over.owner ?? 'me'}@example.com`,
      over.credential === undefined ? 'refresh-token' : over.credential,
    ],
  );
}

async function event(
  sourceId: number,
  uid: string,
  starts: string,
  ends = starts,
  at: string | null = null,
) {
  return insert(
    `INSERT INTO calendar_event (source_id, uid, title, starts_on, ends_on, starts_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [sourceId, uid, uid, starts, ends, at],
  );
}

async function sourceRow(id: number) {
  const s = (await C.getSources()).find((x) => x.id === id);
  if (!s) throw new Error('소스 없음');
  return s;
}

beforeEach(() => {
  vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  m.fetchEvents.mockReset();
});

describeDb('getSources', () => {
  it('lists active sources with a connected flag and never the credential itself', async () => {
    const a = await source({ owner: '규민' });
    const b = await source({ owner: '아내', provider: 'naver', credential: null });
    await source({ owner: '옛것', archived: true });
    const rows = await C.getSources();
    expect(rows.map((r) => [r.id, r.connected])).toEqual([
      [a, 1],
      [b, 0],
    ]);
    expect(rows[0]).not.toHaveProperty('credential');
  });
});

describeDb('getEvents', () => {
  it('returns events overlapping the month, including trips that started before it', async () => {
    const s = await source();
    await event(s, 'before', '2026-08-01');
    await event(s, 'trip', '2026-08-30', '2026-09-02');
    await event(s, 'in', '2026-09-15');
    await event(s, 'tail', '2026-09-30', '2026-10-02');
    await event(s, 'after', '2026-10-01');
    expect((await C.getEvents('2026-09')).map((e) => e.title)).toEqual(['trip', 'in', 'tail']);
  });

  it('orders all-day events before timed ones on the same day, then by time', async () => {
    const s = await source();
    await event(s, 'late', '2026-09-15', '2026-09-15', '18:00:00');
    await event(s, 'allday', '2026-09-15');
    await event(s, 'early', '2026-09-15', '2026-09-15', '09:00:00');
    expect((await C.getEvents('2026-09')).map((e) => e.title)).toEqual(['allday', 'early', 'late']);
  });

  it('leaves out events of an archived source and carries owner and color', async () => {
    const live = await source({ owner: '규민' });
    const gone = await source({ owner: '옛것', archived: true });
    await event(live, 'mine', '2026-09-15');
    await event(gone, 'old', '2026-09-15');
    const rows = await C.getEvents('2026-09');
    expect(rows.map((e) => [e.title, e.owner, e.color])).toEqual([['mine', '규민', '#5b8def']]);
  });
});

describeDb('needsSync against a real row', () => {
  it('does not re-sync right after a sync', async () => {
    const id = await source();
    await q(
      `UPDATE calendar_source SET synced_at = UTC_TIMESTAMP(), synced_year = '2026' WHERE id = ?`,
      [id],
    );
    expect(C.needsSync([await sourceRow(id)], '2026')).toBe(false);
  });

  // mysql2는 DATETIME을 Date로 준다. getSources가 UTC 문자열로 내보내지 않으면 needsSync가
  // 컨테이너 TZ(Asia/Seoul)에서 9시간 늦게 읽어 '24시간마다'가 33시간마다가 된다
  it('re-syncs when the last sync was 25 hours ago', async () => {
    const id = await source();
    await q(
      `UPDATE calendar_source SET synced_at = UTC_TIMESTAMP() - INTERVAL 25 HOUR, synced_year = '2026' WHERE id = ?`,
      [id],
    );
    expect(C.needsSync([await sourceRow(id)], '2026')).toBe(true);
  });
});

/* ── 구글 ───────────────────────────────────────────────── */

type GEvent = Record<string, unknown>;

function google(pages: GEvent[][], opts: { tokenStatus?: number; eventsStatus?: number } = {}) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        const body = new URLSearchParams(String(init.body));
        if (opts.tokenStatus) {
          return Response.json(
            { error_description: 'Token has been expired or revoked.' },
            { status: opts.tokenStatus },
          );
        }
        expect(body.get('grant_type')).toBe('refresh_token');
        expect(body.get('refresh_token')).toBe('refresh-token');
        return Response.json({ access_token: 'access' });
      }
      if (opts.eventsStatus) return new Response('', { status: opts.eventsStatus });
      const page = Number(new URL(url).searchParams.get('pageToken') ?? 0);
      return Response.json({
        items: pages[page],
        nextPageToken: page + 1 < pages.length ? String(page + 1) : undefined,
      });
    }),
  );
  return calls;
}

describeDb('syncSource (Google)', () => {
  it('replaces all events of the source with the two years it fetched and records the year', async () => {
    const s = await source();
    const other = await source({ owner: '아내', provider: 'naver' });
    await event(s, 'stale-2029', '2029-01-01');
    await event(other, 'keep', '2026-09-01');

    const calls = google([
      [
        {
          id: 'allday',
          summary: '휴가',
          start: { date: '2026-09-06' },
          end: { date: '2026-09-09' },
        },
        {
          id: 'timed',
          summary: '치과',
          location: '강남',
          start: { dateTime: '2026-09-07T14:00:00+09:00' },
          end: { dateTime: '2026-09-07T15:30:00+09:00' },
        },
        {
          id: 'gone',
          status: 'cancelled',
          start: { date: '2026-09-10' },
          end: { date: '2026-09-11' },
        },
      ],
      [{ id: 'p2', start: { date: '2027-01-01' }, end: { date: '2027-01-02' } }],
    ]);

    await C.syncSource(await sourceRow(s), '2026');

    const rows = await q(
      `SELECT uid, title, starts_on, ends_on, starts_at, ends_at, location FROM calendar_event WHERE source_id = ? ORDER BY starts_on`,
      [s],
    );
    expect(rows).toEqual([
      // 종일 일정은 끝 날짜가 하루 뒤로 온다 - 하루를 뺀다
      {
        uid: 'allday',
        title: '휴가',
        starts_on: '2026-09-06',
        ends_on: '2026-09-08',
        starts_at: null,
        ends_at: null,
        location: null,
      },
      {
        uid: 'timed',
        title: '치과',
        starts_on: '2026-09-07',
        ends_on: '2026-09-07',
        starts_at: '14:00:00',
        ends_at: '15:30:00',
        location: '강남',
      },
      {
        uid: 'p2',
        title: '제목 없음',
        starts_on: '2027-01-01',
        ends_on: '2027-01-01',
        starts_at: null,
        ends_at: null,
        location: null,
      },
    ]);
    expect(await q('SELECT uid FROM calendar_event WHERE source_id = ?', [other])).toEqual([
      { uid: 'keep' },
    ]);

    const after = await sourceRow(s);
    expect(after.synced_year).toBe('2026');
    expect(after.sync_error).toBeNull();
    expect(after.synced_at).not.toBeNull();

    const first = new URL(calls[1]);
    expect(Object.fromEntries(first.searchParams)).toMatchObject({
      timeMin: '2026-01-01T00:00:00+09:00',
      timeMax: '2027-12-31T23:59:59+09:00',
      singleEvents: 'true',
    });
    expect(calls).toHaveLength(3);
  });

  it('inserts more than one chunk of events', async () => {
    const s = await source();
    const many = Array.from({ length: 450 }, (_, i) => ({
      id: `e${i}`,
      start: { date: '2026-09-01' },
      end: { date: '2026-09-02' },
    }));
    google([many]);
    await C.syncSource(await sourceRow(s), '2026');
    expect(
      Number((await one('SELECT COUNT(*) AS n FROM calendar_event WHERE source_id = ?', [s])).n),
    ).toBe(450);
  });

  it('keeps a one-day all-day event whose end equals its start on that day', async () => {
    const s = await source();
    google([[{ id: 'x', start: { date: '2026-09-06' }, end: { date: '2026-09-06' } }]]);
    await C.syncSource(await sourceRow(s), '2026');
    expect(await one('SELECT starts_on, ends_on FROM calendar_event')).toEqual({
      starts_on: '2026-09-06',
      ends_on: '2026-09-06',
    });
  });

  it('records the token error on the source and keeps the old events', async () => {
    const s = await source();
    await event(s, 'old', '2026-09-01');
    google([], { tokenStatus: 400 });
    await C.syncSource(await sourceRow(s), '2026');
    expect((await sourceRow(s)).sync_error).toBe('Token has been expired or revoked.');
    expect(await q('SELECT uid FROM calendar_event WHERE source_id = ?', [s])).toEqual([
      { uid: 'old' },
    ]);
  });

  it('records a failed events request with its status', async () => {
    const s = await source();
    google([], { eventsStatus: 500 });
    await C.syncSource(await sourceRow(s), '2026');
    expect((await sourceRow(s)).sync_error).toBe('일정을 못 받았습니다 (500)');
  });

  it('does nothing for a source without a credential', async () => {
    const s = await source({ credential: null });
    const calls = google([[]]);
    await C.syncSource(await sourceRow(s), '2026');
    expect(calls).toEqual([]);
  });
});

describeDb('syncSource (Naver)', () => {
  it('stores the events from CalDAV and reports unexpanded recurring events', async () => {
    const s = await source({
      owner: '아내',
      provider: 'naver',
      credential: JSON.stringify({ id: 'wife', password: 'pw' }),
    });
    m.fetchEvents.mockResolvedValue({
      events: [
        {
          uid: 'bd:2026-03-15',
          title: '생일',
          starts_on: '2026-03-15',
          ends_on: '2026-03-15',
          starts_at: null,
          ends_at: null,
          location: null,
          rrule: 'FREQ=YEARLY',
          exdates: [],
          recurrenceId: null,
        },
      ],
      unexpanded: 2,
    });
    await C.syncSource(await sourceRow(s), '2026');
    expect(m.fetchEvents).toHaveBeenCalledWith(
      { id: 'wife', password: 'pw' },
      '2026-01-01',
      '2027-12-31',
    );
    expect(await q('SELECT uid, title FROM calendar_event WHERE source_id = ?', [s])).toEqual([
      { uid: 'bd:2026-03-15', title: '생일' },
    ]);
    const after = await sourceRow(s);
    expect(after.synced_year).toBe('2026');
    expect(after.sync_error).toContain('2건');
  });

  it('clears the error when everything was expanded', async () => {
    const s = await source({
      provider: 'naver',
      credential: JSON.stringify({ id: 'w', password: 'p' }),
    });
    await q(`UPDATE calendar_source SET sync_error = 'old' WHERE id = ?`, [s]);
    m.fetchEvents.mockResolvedValue({ events: [], unexpanded: 0 });
    await C.syncSource(await sourceRow(s), '2026');
    expect((await sourceRow(s)).sync_error).toBeNull();
  });

  it('records a CalDAV failure on the source', async () => {
    const s = await source({
      provider: 'naver',
      credential: JSON.stringify({ id: 'w', password: 'p' }),
    });
    m.fetchEvents.mockRejectedValue(new Error('아이디나 앱 비밀번호가 맞지 않습니다'));
    await C.syncSource(await sourceRow(s), '2026');
    expect((await sourceRow(s)).sync_error).toBe('아이디나 앱 비밀번호가 맞지 않습니다');
  });
});

describeDb('syncAll', () => {
  it('syncs only connected sources', async () => {
    const on = await source({ owner: 'on' });
    const off = await source({ owner: 'off', credential: null });
    const calls = google([
      [{ id: 'x', start: { date: '2026-09-01' }, end: { date: '2026-09-02' } }],
    ]);
    await C.syncAll(await C.getSources(), '2026');
    expect(calls.filter((u) => u.startsWith('https://oauth2'))).toHaveLength(1);
    expect((await sourceRow(on)).synced_year).toBe('2026');
    expect((await sourceRow(off)).synced_year).toBeNull();
  });
});
