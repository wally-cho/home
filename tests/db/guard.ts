/**
 * 테스트 DB 주소 가드.
 *
 * 하네스는 대상 DB를 **지우고 다시 만든다.** 그래서 주소가 운영을 가리키면 안 된다.
 *
 *   - 13306은 운영 RDS로 가는 SSH 터널이다(`npm run tunnel`). 이 포트는 무조건 거절한다
 *   - 호스트는 127.0.0.1 / localhost 만. 원격 DB는 무엇이든 거절한다
 *   - DB 이름이 `home`(운영 이름)이면 거절하고, 이름에 `test`가 없어도 거절한다
 *   - 포트를 생략하면 거절한다. 기본값 3306을 짐작하지 않는다
 *
 * `DATABASE_URL`로 떨어지지 않는다. 그 값은 `.env.local`에서 운영 터널을 가리킨다.
 */

export const DEFAULT_TEST_DATABASE_URL = 'mysql://root:test@127.0.0.1:13307/home_test';

const PRODUCTION_TUNNEL_PORT = '13306';
const SAFE_HOSTS = ['127.0.0.1', 'localhost'];

export interface SafeTestDb {
  url: string;
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

export function resolveTestDbUrl(env: Record<string, string | undefined>): string {
  return env.TEST_DATABASE_URL || DEFAULT_TEST_DATABASE_URL;
}

export function assertSafeTestDbUrl(raw: string): SafeTestDb {
  const u = new URL(raw);
  if (u.protocol !== 'mysql:') {
    throw new Error(`테스트 DB 주소는 mysql:// 이어야 합니다 (${u.protocol})`);
  }
  if (!SAFE_HOSTS.includes(u.hostname)) {
    throw new Error(`테스트 DB host는 127.0.0.1 또는 localhost만 허용합니다 (${u.hostname})`);
  }
  if (!u.port) {
    throw new Error('테스트 DB 주소에 port를 적어주세요. 기본 포트를 짐작하지 않습니다');
  }
  if (u.port === PRODUCTION_TUNNEL_PORT) {
    throw new Error('포트 13306은 운영 DB로 가는 SSH 터널입니다. 테스트에 쓰지 않습니다');
  }
  const database = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!database) throw new Error('테스트 DB 이름이 비어 있습니다');
  if (database === 'home') {
    throw new Error('DB 이름 home은 운영 DB입니다. 테스트에 쓰지 않습니다');
  }
  if (!/test/i.test(database)) {
    throw new Error(`테스트 DB 이름에는 test가 들어가야 합니다 (${database})`);
  }
  return {
    url: raw,
    host: u.hostname,
    port: Number(u.port),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database,
  };
}

/** 하네스가 만드는 원본 스냅샷 스키마. 테스트마다 여기서 다시 채운다 */
export function seedSchemaOf(database: string): string {
  return `${database}_seed`;
}
