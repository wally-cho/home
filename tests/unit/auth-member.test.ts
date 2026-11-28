import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * 로그인할 때 구성원 줄을 만든다(auth.ts의 signIn → lib/members.ts의 ensureMember).
 * DB가 안 돼도 로그인은 막지 않는다.
 */

const h = vi.hoisted(() => ({
  config: null as null | { callbacks: unknown },
  ensureMember: vi.fn<(id: string, name: string) => Promise<void>>(async () => undefined),
}));

vi.mock('next-auth', () => ({
  default: vi.fn((cfg) => {
    h.config = cfg;
    return { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() };
  }),
}));
vi.mock('next-auth/providers/kakao', () => ({ default: { id: 'kakao' } }));
vi.mock('@/lib/members', () => ({ ensureMember: h.ensureMember }));

type SignIn = (a: { account?: unknown; profile?: unknown }) => Promise<boolean>;

async function signIn(allowed: string): Promise<SignIn> {
  vi.resetModules();
  vi.stubEnv('ALLOWED_KAKAO_IDS', allowed);
  await import('@/auth');
  return (h.config!.callbacks as { signIn: SignIn }).signIn;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  h.ensureMember.mockReset();
});

describe('member row at sign-in', () => {
  it('creates the member row with the Kakao nickname for an allowed account', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const fn = await signIn('111');
    await expect(fn({ profile: { id: 111, properties: { nickname: '가람' } } })).resolves.toBe(
      true,
    );
    expect(h.ensureMember).toHaveBeenCalledWith('111', '가람');
  });

  it('does not touch members for a rejected account', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fn = await signIn('111');
    await expect(fn({ profile: { id: 999 } })).resolves.toBe(false);
    expect(h.ensureMember).not.toHaveBeenCalled();
  });

  it('still lets the person in when the database is down, and logs it', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.ensureMember.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const fn = await signIn('111');
    await expect(fn({ profile: { id: 111 } })).resolves.toBe(true);
    expect(error.mock.calls[0][0]).toContain('구성원');
  });

  it('never holds sign-in for more than 1.5s when the database hangs', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    h.ensureMember.mockImplementationOnce(() => new Promise(() => {}));
    const fn = await signIn('111');
    vi.useFakeTimers();
    try {
      let done = false;
      const p = fn({ profile: { id: 111, properties: { nickname: '가람' } } }).then((v) => {
        done = true;
        return v;
      });
      await vi.advanceTimersByTimeAsync(1_400);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      await expect(p).resolves.toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
