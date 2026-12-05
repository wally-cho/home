import { describe, expect, it } from 'vitest';
import { BIRTHDAY_COOKIE, isBirthday } from '@/lib/schedule-filter';

describe('isBirthday', () => {
  it('matches any title that contains 생일', () => {
    // 탄생일도 `생일`이 들어 있다. 들어가면 뺀다 - 단어를 가르기 시작하면 무엇이 왜 빠졌는지 설명할 수 없다
    for (const t of ['가람 생일', '생일파티', '나래 생일 저녁', '생일선물 사기', '탄생일']) {
      expect(isBirthday(t)).toBe(true);
    }
  });

  it('leaves out words the instruction did not name', () => {
    for (const t of ['생신', 'Birthday', '생 일', '']) {
      expect(isBirthday(t)).toBe(false);
    }
  });

  it('matches decomposed (NFD) hangul too', () => {
    const nfd = `나래 ${'생일'.normalize('NFD')}`;
    expect(nfd.includes('생일')).toBe(false);
    expect(isBirthday(nfd)).toBe(true);
  });

  it('names the cookie the server page reads', () => {
    expect(BIRTHDAY_COOKIE).toBe('sbh');
  });
});
