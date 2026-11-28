import { describe, expect, it } from 'vitest';
import { assertSafeTestDbUrl, resolveTestDbUrl, DEFAULT_TEST_DATABASE_URL } from '../db/guard';

// 13306은 운영 RDS로 가는 SSH 터널이다(npm run tunnel). 하네스는 DB를 지우고 다시
// 만든다 - 이 가드가 뚫리면 운영 데이터가 통째로 사라진다.

describe('assertSafeTestDbUrl', () => {
  it('accepts the documented local test database', () => {
    expect(assertSafeTestDbUrl('mysql://root:test@127.0.0.1:13307/home_test').database).toBe(
      'home_test',
    );
  });

  it('accepts localhost as host', () => {
    expect(() => assertSafeTestDbUrl('mysql://root:test@localhost:13307/home_test')).not.toThrow();
  });

  it('refuses port 13306 because it is the production tunnel', () => {
    expect(() => assertSafeTestDbUrl('mysql://root:test@127.0.0.1:13306/home_test')).toThrow(
      /13306/,
    );
  });

  it('refuses a remote host', () => {
    expect(() =>
      assertSafeTestDbUrl('mysql://root:test@tium-mysql.example.com:13307/home_test'),
    ).toThrow(/host/i);
  });

  it('refuses the production database name even on a safe host and port', () => {
    expect(() => assertSafeTestDbUrl('mysql://root:test@127.0.0.1:13307/home')).toThrow(/home/);
  });

  it('refuses a database name that does not say test', () => {
    expect(() => assertSafeTestDbUrl('mysql://root:test@127.0.0.1:13307/wallet')).toThrow(/test/);
  });

  it('refuses a URL without a database name', () => {
    expect(() => assertSafeTestDbUrl('mysql://root:test@127.0.0.1:13307/')).toThrow();
  });

  it('refuses a non-mysql scheme', () => {
    expect(() => assertSafeTestDbUrl('postgres://root:test@127.0.0.1:13307/home_test')).toThrow();
  });

  it('refuses a URL with no explicit port so the default 3306 is never guessed', () => {
    expect(() => assertSafeTestDbUrl('mysql://root:test@127.0.0.1/home_test')).toThrow(/port/i);
  });
});

describe('resolveTestDbUrl', () => {
  it('uses TEST_DATABASE_URL when it is set', () => {
    expect(resolveTestDbUrl({ TEST_DATABASE_URL: 'mysql://u:p@127.0.0.1:13399/x_test' })).toBe(
      'mysql://u:p@127.0.0.1:13399/x_test',
    );
  });

  it('falls back to the local container URL when nothing is set', () => {
    expect(resolveTestDbUrl({})).toBe(DEFAULT_TEST_DATABASE_URL);
  });

  it('never falls back to DATABASE_URL, which may point at the production tunnel', () => {
    expect(resolveTestDbUrl({ DATABASE_URL: 'mysql://home:x@127.0.0.1:13306/home' })).toBe(
      DEFAULT_TEST_DATABASE_URL,
    );
  });
});
