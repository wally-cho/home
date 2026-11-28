import { describe, expect, it } from 'vitest';
import nextConfig, { SECURITY_HEADERS, SW_HEADERS } from '@/next.config';

describe('next.config security headers', () => {
  it('sends the anti-framing and hardening headers on every path', async () => {
    const rules = await nextConfig.headers!();
    expect(rules).toEqual([
      { source: '/:path*', headers: SECURITY_HEADERS },
      { source: '/sw.js', headers: SW_HEADERS },
    ]);
    const h = Object.fromEntries(SECURITY_HEADERS.map((x) => [x.key, x.value]));
    expect(h).toEqual({
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
  });

  // 전체 CSP를 넣으면 Next의 인라인 스크립트가 막힌다. 지시어는 하나뿐이어야 한다
  it('keeps the CSP to frame-ancestors only', () => {
    const csp = SECURITY_HEADERS.find((x) => x.key === 'Content-Security-Policy')!.value;
    expect(
      csp
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean),
    ).toEqual(["frame-ancestors 'none'"]);
  });

  // 서비스 워커가 캐시에 남으면 새 버전이 늦게 퍼진다
  it('serves /sw.js without caching', () => {
    expect(SW_HEADERS).toEqual([{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }]);
  });

  it('keeps the standalone output for Docker', () => {
    expect(nextConfig.output).toBe('standalone');
  });
});
