import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getRedirectUrl, unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { config, proxy } from '@/proxy';
import nextConfig from '@/next.config';

const SECRET = 'origin-secret';

function req(path: string, opts: { origin?: string; cookies?: Record<string, string> } = {}) {
  const headers = new Headers();
  if (opts.origin !== undefined) headers.set('x-origin-verify', opts.origin);
  const cookie = Object.entries(opts.cookies ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
  if (cookie) headers.set('cookie', cookie);
  return new NextRequest(`https://home.example.test${path}`, { headers });
}

const SESSION = { 'authjs.session-token': 'x' };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('origin verification', () => {
  it('refuses a request without the CloudFront header when the secret is set', () => {
    vi.stubEnv('ORIGIN_VERIFY_SECRET', SECRET);
    expect(proxy(req('/wallet', { cookies: SESSION })).status).toBe(403);
  });

  it('refuses a wrong header value', () => {
    vi.stubEnv('ORIGIN_VERIFY_SECRET', SECRET);
    expect(proxy(req('/wallet', { origin: 'nope', cookies: SESSION })).status).toBe(403);
  });

  it('refuses public pages too when the header is missing', () => {
    vi.stubEnv('ORIGIN_VERIFY_SECRET', SECRET);
    expect(proxy(req('/login')).status).toBe(403);
  });

  it('lets the health check through without the header', () => {
    vi.stubEnv('ORIGIN_VERIFY_SECRET', SECRET);
    expect(proxy(req('/api/health')).status).toBe(200);
  });

  it('passes a request with the right header', () => {
    vi.stubEnv('ORIGIN_VERIFY_SECRET', SECRET);
    expect(proxy(req('/wallet', { origin: SECRET, cookies: SESSION })).status).toBe(200);
  });

  it('skips the check when no secret is configured (local dev)', () => {
    vi.stubEnv('ORIGIN_VERIFY_SECRET', '');
    expect(proxy(req('/wallet', { cookies: SESSION })).status).toBe(200);
  });
});

describe('login gate', () => {
  it.each(['/login', '/privacy', '/api/auth/callback/kakao', '/api/health'])(
    'lets %s through without a session',
    (path) => {
      expect(proxy(req(path)).status).toBe(200);
    },
  );

  it('does not treat a path that only starts with a public name as public', () => {
    const res = proxy(req('/loginx'));
    expect(getRedirectUrl(res)).toBe('https://home.example.test/login');
  });

  it('redirects to /login without the original query when there is no session', () => {
    const res = proxy(req('/wallet/plan?m=2026-08'));
    expect(res.status).toBe(307);
    expect(getRedirectUrl(res)).toBe('https://home.example.test/login');
  });

  it('accepts the __Secure- session cookie used over https', () => {
    expect(
      proxy(req('/wallet', { cookies: { '__Secure-authjs.session-token': 'x' } })).status,
    ).toBe(200);
  });
});

// `/`는 허브다. 마지막으로 본 영역을 쿠키에 적지 않는다(설계 i-13 #10)
describe('no area cookie', () => {
  it('never writes the old last-area cookie', () => {
    for (const path of ['/schedule', '/wallet/plan', '/']) {
      const res = proxy(req(path, { cookies: SESSION }));
      expect(res.status).toBe(200);
      expect(res.cookies.get('wa')).toBeUndefined();
    }
  });
});

describe('matcher', () => {
  // 이미지 최적화기는 public/ 파일을 x-origin-verify 없이 자기 자신에게 다시 요청한다.
  // 정적 자산을 matcher에서 빼둔 것을 되돌리면 운영에서만 이미지가 깨진다
  it.each([
    '/_next/static/chunks/main.js',
    '/_next/image?url=%2Ficon.png&w=64&q=75',
    '/favicon.ico',
    '/icon.png',
    '/photo.jpeg',
    '/manifest.webmanifest',
    '/robots.txt',
    '/sitemap.xml',
    '/logo.svg',
  ])('does not run on static asset %s', (url) => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig, url })).toBe(false);
  });

  it.each(['/', '/wallet', '/wallet/plan', '/api/health', '/login', '/api/calendar/sync'])(
    'runs on %s',
    (url) => {
      expect(unstable_doesMiddlewareMatch({ config, nextConfig, url })).toBe(true);
    },
  );
});
