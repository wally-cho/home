import { afterAll, beforeEach, inject } from 'vitest';
import { closePool } from '@/lib/db';
import { assertSafeTestDbUrl } from './guard';
import { closeResetConnection, resetDb } from './reset';

/**
 * db 프로젝트의 파일마다 도는 준비.
 *
 * lib/db.ts는 `DATABASE_URL`을 읽는다. 셸에 무엇이 들어 있든(운영 터널일 수도 있다)
 * 가드를 다시 통과한 테스트 주소로 **덮어쓴다.** 못 붙었으면 지워서 어떤 쿼리도
 * 운영으로 나가지 못하게 한다.
 */
const url = inject('testDbUrl');

if (url) {
  process.env.DATABASE_URL = assertSafeTestDbUrl(url).url;
  // 이 워커에서 이미 풀이 만들어져 있었다면 버린다. 다른 주소로 만든 풀일 수 있다
  globalThis.__homePool = undefined;

  beforeEach(async () => {
    await resetDb(url);
  });

  afterAll(async () => {
    await closePool();
    await closeResetConnection();
  });
} else {
  delete process.env.DATABASE_URL;
}
