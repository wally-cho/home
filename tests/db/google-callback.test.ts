import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CAL_COLORS } from '@/lib/calendar';
import { describeDb, insert, one, q } from './helpers';

const m = vi.hoisted(() => ({
  currentUser: vi.fn(async (): Promise<string | null> => '111'),
  // 13자. owner는 12자로 자른다
  auth: vi.fn(async () => ({ user: { name: '가람가람아주긴닉네임입니다', kakaoId: '111' } })),
}));
vi.mock('@/auth', () => ({ currentUser: m.currentUser, auth: m.auth }));

const { GET } = await import('@/app/api/calendar/google/callback/route');

const SITE = 'https://home.example.test';

function google(
  opts: { token?: Record<string, unknown>; tokenStatus?: number; account?: string | null } = {},
) {
  const bodies: URLSearchParams[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        bodies.push(new URLSearchParams(String(init.body)));
        return Response.json(opts.token ?? { refresh_token: 'r-new', access_token: 'a' }, {
          status: opts.tokenStatus ?? 200,
        });
      }
      if (url === 'https://www.googleapis.com/calendar/v3/calendars/primary') {
        if (opts.account === null) return new Response('', { status: 403 });
        return Response.json({ id: opts.account ?? 'me@gmail.com' });
      }
      throw new Error(`unexpected ${url}`);
    }),
  );
  return bodies;
}

/**
 * 구글이 돌려보내는 요청. 기본으로 시작 라우트가 심은 state 쿠키와 같은 state를 싣는다.
 * `state`·`cookie`를 따로 주면 그 값으로 보낸다(null이면 뺀다).
 */
function call(query: string, opts: { state?: string | null; cookie?: string | null } = {}) {
  const state = opts.state === undefined ? 'st8' : opts.state;
  const cookie = opts.cookie === undefined ? 'st8' : opts.cookie;
  const sep = query.includes('?') ? '&' : '?';
  const url = `http://ec2-internal:3001/api/calendar/google/callback${query}${state === null ? '' : `${sep}state=${state}`}`;
  return GET(
    new Request(url, {
      headers: cookie === null ? {} : { cookie: `other=1; gcal_state=${cookie}` },
    }),
  );
}

function location(res: Response) {
  return new URL(res.headers.get('location')!);
}

beforeEach(() => {
  vi.stubEnv('AUTH_URL', SITE);
  vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
  m.currentUser.mockImplementation(async () => '111');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describeDb('GET /api/calendar/google/callback', () => {
  it('sends a signed-out visitor to the public login page', async () => {
    m.currentUser.mockImplementation(async () => null);
    const res = await call('?code=abc');
    expect(res.headers.get('location')).toBe(`${SITE}/login`);
  });

  it('goes back with cal=denied when the user declined', async () => {
    const res = await call('?error=access_denied');
    expect(location(res).href).toBe(`${SITE}/schedule/settings?cal=denied`);
  });

  it('goes back with cal=denied when no code came back', async () => {
    expect(location(await call('')).searchParams.get('cal')).toBe('denied');
  });

  it('creates a source with the refresh token, the Google account and the next color', async () => {
    const bodies = google();
    const res = await call('?code=abc');
    // 바깥 주소(AUTH_URL)로 돌아간다. 컨테이너가 본 http://ec2-internal 이 아니다
    expect(location(res).href).toBe(`${SITE}/schedule/settings?cal=ok`);
    expect(bodies[0].get('redirect_uri')).toBe(`${SITE}/api/calendar/google/callback`);
    expect(bodies[0].get('code')).toBe('abc');
    expect(
      await one(
        'SELECT owner, provider, account, credential, color, sort_order FROM calendar_source',
      ),
    ).toEqual({
      owner: '가람가람아주긴닉네임입니',
      provider: 'google',
      account: 'me@gmail.com',
      credential: 'r-new',
      color: '#2a5ba0',
      sort_order: 0,
    });
  });

  it('reconnects the same account in place and keeps the name set in settings', async () => {
    const id = await insert(
      `INSERT INTO calendar_source (owner, provider, account, credential, color, archived_at, sync_error, synced_at)
       VALUES ('가람', 'google', 'me@gmail.com', NULL, '#7a9e7e', NOW(), 'old', NOW())`,
    );
    google();
    await call('?code=abc');
    expect(
      await q(
        'SELECT id, owner, credential, color, archived_at, sync_error, synced_at FROM calendar_source',
      ),
    ).toEqual([
      {
        id,
        owner: '가람',
        credential: 'r-new',
        color: '#7a9e7e',
        archived_at: null,
        sync_error: null,
        synced_at: null,
      },
    ]);
  });

  it('falls back to matching by name when the account cannot be read', async () => {
    const id = await insert(
      `INSERT INTO calendar_source (owner, provider, account, credential, color) VALUES ('가람가람아주긴닉네임입니', 'google', NULL, NULL, '#5b8def')`,
    );
    google({ account: null });
    await call('?code=abc');
    expect(await q('SELECT id, credential, account FROM calendar_source')).toEqual([
      { id, credential: 'r-new', account: null },
    ]);
  });

  it('gives the second source the second color', async () => {
    await insert(
      `INSERT INTO calendar_source (owner, provider, account, color) VALUES ('아내', 'naver', 'wife', '#5b8def')`,
    );
    google();
    await call('?code=abc');
    expect(
      await one(`SELECT color, sort_order FROM calendar_source WHERE provider = 'google'`),
    ).toEqual({ color: CAL_COLORS[1], sort_order: 10 });
  });

  it('saves nothing and reports cal=fail when Google gives no refresh token', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    google({ token: { access_token: 'only' } });
    const res = await call('?code=abc');
    expect(location(res).searchParams.get('cal')).toBe('fail');
    expect(Number((await one('SELECT COUNT(*) AS n FROM calendar_source')).n)).toBe(0);
  });

  it('reports cal=fail when the token exchange is rejected', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    google({ token: { error_description: 'Bad Request' }, tokenStatus: 400 });
    expect(location(await call('?code=abc')).searchParams.get('cal')).toBe('fail');
  });

  it('refuses a callback whose state does not match the cookie, without calling Google or saving', async () => {
    const bodies = google();
    for (const opts of [
      { state: 'other' },
      { state: null },
      { cookie: null },
      { state: 'st8x', cookie: 'st8' },
    ]) {
      const res = await call('?code=abc', opts);
      expect(location(res).searchParams.get('cal')).toBe('fail');
      // 쿠키는 한 번 쓰고 지운다
      expect(res.cookies.get('gcal_state')).toMatchObject({
        value: '',
        maxAge: 0,
        path: '/api/calendar/google',
      });
    }
    expect(bodies).toEqual([]);
    expect(await q('SELECT id FROM calendar_source')).toEqual([]);
  });

  it('clears the state cookie on success too', async () => {
    google();
    const res = await call('?code=abc');
    expect(location(res).searchParams.get('cal')).toBe('ok');
    expect(res.cookies.get('gcal_state')?.maxAge).toBe(0);
  });
});
