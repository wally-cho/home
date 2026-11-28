import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * DB나 바깥 서비스를 부르지 않고 확인할 수 있는 라우트들.
 * 구글 콜백은 DB에 쓰는 것이 핵심이라 tests/db 쪽에 있다.
 */

const m = vi.hoisted(() => ({
  currentUser: vi.fn(),
  queryOne: vi.fn(),
  getSources: vi.fn(),
  syncAll: vi.fn(),
  cookie: undefined as string | undefined,
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
}));

vi.mock('@/auth', () => ({ currentUser: m.currentUser }));
vi.mock('@/lib/db', () => ({ queryOne: m.queryOne }));
vi.mock('@/lib/calendar', async (orig) => ({
  ...(await orig<typeof import('@/lib/calendar')>()),
  getSources: m.getSources,
  syncAll: m.syncAll,
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      m.cookie && (name === 'wm' || name === 'wa') ? { value: m.cookie } : undefined,
  }),
}));
vi.mock('next/navigation', () => ({ redirect: m.redirect }));

beforeEach(() => {
  vi.stubEnv('AUTH_URL', 'https://home.example.test');
  vi.stubEnv('GOOGLE_CLIENT_ID', 'client-123');
  m.cookie = undefined;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('GET /api/health', () => {
  it('reports ok when the database answers', async () => {
    m.queryOne.mockResolvedValue({ ok: 1 });
    const { GET } = await import('@/app/api/health/route');
    const res = await GET();
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ status: 'ok', db: 'ok' });
  });

  it('answers 503 with the error when the database is down', async () => {
    m.queryOne.mockRejectedValue(new Error('ECONNREFUSED'));
    const { GET } = await import('@/app/api/health/route');
    const res = await GET();
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({
      status: 'error',
      db: 'fail',
      message: 'ECONNREFUSED',
    });
  });
});

describe('POST /api/calendar/sync', () => {
  it('refuses without an allowed user and does not sync', async () => {
    m.currentUser.mockResolvedValue(null);
    const { POST } = await import('@/app/api/calendar/sync/route');
    const res = await POST();
    expect(res.status).toBe(401);
    expect(m.syncAll).not.toHaveBeenCalled();
  });

  it('syncs every source for the year of the shared month cookie', async () => {
    m.currentUser.mockResolvedValue('111');
    m.cookie = '2027-03';
    const sources = [{ id: 1 }];
    m.getSources.mockResolvedValue(sources);
    const { POST } = await import('@/app/api/calendar/sync/route');
    const res = await POST();
    expect(res.status).toBe(200);
    expect(m.syncAll).toHaveBeenCalledWith(sources, '2027');
  });
});

describe('GET /api/calendar/google/start', () => {
  it('sends a signed-out visitor to the public login URL', async () => {
    m.currentUser.mockResolvedValue(null);
    const { GET } = await import('@/app/api/calendar/google/start/route');
    const res = await GET();
    expect(res.headers.get('location')).toBe('https://home.example.test/login');
  });

  it('asks Google for read-only calendar access with a refresh token', async () => {
    m.currentUser.mockResolvedValue('111');
    const { GET } = await import('@/app/api/calendar/google/start/route');
    const res = await GET();
    const to = new URL(res.headers.get('location')!);
    expect(to.origin + to.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(to.searchParams)).toEqual({
      client_id: 'client-123',
      redirect_uri: 'https://home.example.test/api/calendar/google/callback',
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/calendar.readonly',
      access_type: 'offline',
      prompt: 'consent',
      state: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it('puts the same random state in a short-lived httpOnly cookie scoped to the Google routes', async () => {
    m.currentUser.mockResolvedValue('111');
    const { GET } = await import('@/app/api/calendar/google/start/route');
    const a = await GET();
    const b = await GET();
    const state = new URL(a.headers.get('location')!).searchParams.get('state');
    const cookie = a.cookies.get('gcal_state');
    expect(cookie?.value).toBe(state);
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      maxAge: 600,
      path: '/api/calendar/google',
    });
    expect(b.cookies.get('gcal_state')?.value).not.toBe(state);
  });

  it('marks the cookie not secure when the site itself is plain http (local dev)', async () => {
    vi.stubEnv('AUTH_URL', 'http://localhost:3001');
    m.currentUser.mockResolvedValue('111');
    const { GET } = await import('@/app/api/calendar/google/start/route');
    expect((await GET()).cookies.get('gcal_state')?.secure).toBe(false);
  });
});

describe('robots.txt', () => {
  it('opens only the privacy page to crawlers', async () => {
    const { default: robots } = await import('@/app/robots');
    expect(robots()).toEqual({ rules: [{ userAgent: '*', allow: '/privacy', disallow: '/' }] });
  });
});

describe('root page (hub)', () => {
  // 허브 화면 자체는 프론트 쪽 테스트가 본다. 여기서는 문지기만 확인한다
  it('sends a visitor who is not on the allow list to /login before rendering anything', async () => {
    m.currentUser.mockResolvedValue(null);
    const { default: RootPage } = await import('@/app/page');
    await expect(RootPage()).rejects.toThrow('REDIRECT /login');
  });
});
