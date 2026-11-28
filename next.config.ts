import type { NextConfig } from 'next';

/**
 * 모든 응답에 붙이는 보안 헤더.
 *
 * 다른 사이트가 이 화면을 iframe에 넣지 못하게 한다(클릭재킹) - 급여·대출이 든 화면이다.
 * X-Frame-Options는 옛 브라우저용, frame-ancestors는 지금 브라우저용이다. CSP는 이 지시어
 * 하나만 둔다 - 전체 CSP는 Next의 인라인 스크립트와 얽혀 따로 설계해야 한다.
 *
 * 정적 자산·이미지 최적화기·OAuth 리디렉션에는 영향이 없다. 응답 헤더라 요청을 막지 않고,
 * frame-ancestors는 최상위 이동(구글·카카오에서 돌아오는 리디렉션)에는 걸리지 않는다.
 */
export const SECURITY_HEADERS = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
];

export const SW_HEADERS = [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }];

const nextConfig: NextConfig = {
  // Docker 배포용. .next/standalone 에 실행에 필요한 것만 모아준다
  output: 'standalone',
  async headers() {
    return [
      { source: '/:path*', headers: SECURITY_HEADERS },
      // 서비스 워커는 엣지·브라우저 캐시에 남으면 새 버전이 늦게 퍼진다. 등록도 updateViaCache: 'none'
      { source: '/sw.js', headers: SW_HEADERS },
    ];
  },
};

export default nextConfig;
