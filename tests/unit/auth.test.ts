import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * auth.ts는 허용 목록을 모듈을 읽을 때 한 번 만든다. 그래서 테스트마다 환경변수를
 * 바꾸고 모듈을 새로 읽는다. Auth.js 자체는 흉내만 낸다 - 넘긴 설정(콜백)을 잡아서 직접 부른다.
 */

type Callbacks = {
  signIn: (a: { account?: unknown; profile?: unknown }) => Promise<boolean>;
  jwt: (a: {
    token: Record<string, unknown>;
    account?: unknown;
    profile?: unknown;
  }) => Promise<Record<string, unknown>>;
  session: (a: {
    session: { user?: Record<string, unknown> };
    token: Record<string, unknown>;
  }) => Promise<{ user: Record<string, unknown> }>;
};

const h = vi.hoisted(() => ({
  config: null as null | { callbacks: unknown; pages: unknown; session: unknown },
  auth: vi.fn(),
}));

vi.mock('next-auth', () => ({
  default: vi.fn((cfg) => {
    h.config = cfg;
    return { handlers: {}, auth: h.auth, signIn: vi.fn(), signOut: vi.fn() };
  }),
}));
vi.mock('next-auth/providers/kakao', () => ({ default: { id: 'kakao' } }));

async function load(allowed: string | undefined) {
  vi.resetModules();
  vi.stubEnv('ALLOWED_KAKAO_IDS', allowed);
  const mod = await import('@/auth');
  return { ...mod, callbacks: h.config!.callbacks as Callbacks };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  h.auth.mockReset();
});

describe('isAllowed', () => {
  it('blocks everyone when the allow list is unset', async () => {
    const { isAllowed } = await load(undefined);
    expect(isAllowed('111')).toBe(false);
  });

  it('blocks everyone when the allow list is empty or only commas', async () => {
    expect((await load('')).isAllowed('111')).toBe(false);
    expect((await load(' , ,')).isAllowed('111')).toBe(false);
  });

  it('lets in only the listed ids, ignoring spaces around commas', async () => {
    const { isAllowed } = await load(' 111 , 222 ');
    expect(isAllowed('111')).toBe(true);
    expect(isAllowed('222')).toBe(true);
    expect(isAllowed('333')).toBe(false);
  });

  it('opens to any account when the list is exactly *', async () => {
    const { isAllowed } = await load('*');
    expect(isAllowed('anyone')).toBe(true);
  });

  it('does not treat * as a wildcard when mixed with real ids', async () => {
    const { isAllowed } = await load('*,111');
    expect(isAllowed('999')).toBe(false);
  });

  it('rejects an empty, null or undefined id even when open to everyone', async () => {
    const { isAllowed } = await load('*');
    expect(isAllowed('')).toBe(false);
    expect(isAllowed(null)).toBe(false);
    expect(isAllowed(undefined)).toBe(false);
  });
});

describe('currentUser (checked on every request)', () => {
  it('returns the kakao id of an allowed session', async () => {
    const { currentUser } = await load('111');
    h.auth.mockResolvedValue({ user: { kakaoId: '111' } });
    await expect(currentUser()).resolves.toBe('111');
  });

  it('returns null for a valid session whose id was removed from the list', async () => {
    const { currentUser } = await load('222');
    h.auth.mockResolvedValue({ user: { kakaoId: '111' } });
    await expect(currentUser()).resolves.toBeNull();
  });

  it('returns null without a session', async () => {
    const { currentUser } = await load('111');
    h.auth.mockResolvedValue(null);
    await expect(currentUser()).resolves.toBeNull();
  });
});

describe('Auth.js config', () => {
  it('uses JWT sessions and the custom login page for sign-in and errors', async () => {
    await load('111');
    expect(h.config?.session).toEqual({ strategy: 'jwt' });
    expect(h.config?.pages).toEqual({ signIn: '/login', error: '/login' });
  });
});

describe('signIn callback', () => {
  it('accepts an allowed account and logs its id', async () => {
    const { callbacks } = await load('111');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await expect(
      callbacks.signIn({ profile: { id: 111, properties: { nickname: '규민' } } }),
    ).resolves.toBe(true);
    expect(log.mock.calls[0][0]).toContain('111');
  });

  it('notes in the log when the site is open to everyone', async () => {
    const { callbacks } = await load('*');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await callbacks.signIn({ profile: { id: 5 } });
    expect(log.mock.calls[0][0]).toContain('전체 개방');
  });

  it('rejects an account that is not listed and still logs its id', async () => {
    const { callbacks } = await load('111');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(callbacks.signIn({ profile: { id: 999 } })).resolves.toBe(false);
    expect(warn.mock.calls[0][0]).toContain('999');
  });

  it('falls back to the provider account id when the profile has none', async () => {
    const { callbacks } = await load('777');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await expect(callbacks.signIn({ account: { providerAccountId: '777' } })).resolves.toBe(true);
  });

  it('rejects when no id can be found at all', async () => {
    const { callbacks } = await load('*');
    await expect(callbacks.signIn({})).resolves.toBe(false);
  });
});

describe('jwt and session callbacks', () => {
  it('stores the kakao id and nickname on first sign-in', async () => {
    const { callbacks } = await load('111');
    const token = await callbacks.jwt({
      token: {},
      account: { providerAccountId: '111' },
      profile: { id: 111, properties: { nickname: '규민' } },
    });
    expect(token).toMatchObject({ kakaoId: '111', name: '규민' });
  });

  it('uses a placeholder name when the profile has no nickname', async () => {
    const { callbacks } = await load('111');
    const token = await callbacks.jwt({
      token: {},
      account: { providerAccountId: '9' },
      profile: { id: 9 },
    });
    expect(token.name).toBe('이름없음');
  });

  it('leaves the token alone on later requests', async () => {
    const { callbacks } = await load('111');
    const token = { kakaoId: '111', name: '규민' };
    await expect(callbacks.jwt({ token })).resolves.toEqual({ kakaoId: '111', name: '규민' });
  });

  it('copies the kakao id and name into the session', async () => {
    const { callbacks } = await load('111');
    const s = await callbacks.session({
      session: { user: { email: null } },
      token: { kakaoId: '111', name: '규민' },
    });
    expect(s.user).toEqual({ email: null, kakaoId: '111', name: '규민' });
  });

  it('puts an empty kakao id into the session when the token has none', async () => {
    const { callbacks } = await load('111');
    const s = await callbacks.session({ session: {}, token: {} });
    expect(s.user.kakaoId).toBe('');
  });
});
