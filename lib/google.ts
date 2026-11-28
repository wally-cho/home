import 'server-only';
import { randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * 바깥에서 보이는 주소로 URL을 만든다.
 *
 * **`request.url`을 쓰지 않는다.** CloudFront가 EC2:3001로 넘길 때 컨테이너가 보는
 * 요청은 `http://`다. 그걸로 리디렉션 주소를 만들면 구글에 `http://home.devckm.kr/...`
 * 이 가고, 구글은 localhost가 아닌 http를 정책 위반으로 막는다(`400 invalid_request`).
 * 로컬 dev는 원래 http라 여기서는 절대 재현되지 않는다 - 오리진 검증과 같은 종류의 함정이다.
 *
 * `AUTH_URL`이 유일하게 바깥 주소를 안다. 구글 콘솔에 등록한 리디렉션 URI와
 * 글자 하나까지 같아야 한다.
 */
export function siteUrl(path: string): string {
  const base = process.env.AUTH_URL;
  if (!base) throw new Error('AUTH_URL이 없습니다');
  return new URL(path, base).href;
}

export const googleRedirectUri = () => siteUrl('/api/calendar/google/callback');

/**
 * 구글 연결의 `state`. 동의 화면으로 보낼 때 무작위 값을 쿠키와 URL에 함께 싣고, 돌아올 때
 * 둘이 같은지 본다. 없으면 남이 만든 링크(`/callback?code=그사람의코드`)를 우리 사용자가
 * 누르는 순간 **남의 구글 캘린더가 우리 가계에 연결된다**(로그인 CSRF와 같은 종류).
 *
 * 쿠키는 콜백 경로에만 가고 10분이면 사라진다. 동의 화면에서 돌아오는 것은 구글이 보내는
 * 최상위 GET이라 SameSite=Lax로 충분하다.
 */
export const GOOGLE_STATE_COOKIE = 'gcal_state';
export const GOOGLE_STATE_PATH = '/api/calendar/google';
export const GOOGLE_STATE_MAX_AGE = 600;

export function newGoogleState(): string {
  return randomBytes(32).toString('hex');
}

/** 쿠키 값과 돌아온 값이 같은가. 길이가 다르거나 하나라도 없으면 거짓. 시간 차로 새지 않게 비교한다 */
export function sameGoogleState(cookie: string | null | undefined, query: string | null): boolean {
  if (!cookie || !query) return false;
  const a = Buffer.from(cookie);
  const b = Buffer.from(query);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 요청의 Cookie 헤더에서 한 값을 꺼낸다 */
export function cookieOf(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name)
      return decodeURIComponent(part.slice(at + 1).trim());
  }
  return null;
}
