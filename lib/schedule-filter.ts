/**
 * 일정의 생일 빼기. 서버 페이지(쿠키를 읽는다)와 클라이언트 화면(거르고 쿠키를 쓴다)이 같이 쓴다.
 * 그래서 directive 없는 파일에 둔다 - `'use client'` 파일의 상수는 서버에 참조로만 온다.
 */

/** 켜면 `1`, 끄면 지운다. 기기별로 1년 */
export const BIRTHDAY_COOKIE = 'sbh';
export const BIRTHDAY_COOKIE_SECONDS = 60 * 60 * 24 * 365;

/**
 * 제목에 `생일`이 들어가면 생일이다. 들어가면 뺀다 - "생일 저녁은 약속이니 남길까"를 코드가 가르기
 * 시작하면 무엇이 왜 빠졌는지 설명할 수 없다. 위치는 보지 않는다.
 * 자모가 갈라진 글자(NFD)로 오면 `includes`가 조용히 거짓이 되므로 한 번 모은다.
 */
export function isBirthday(title: string): boolean {
  return title.normalize('NFC').includes('생일');
}
