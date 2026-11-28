import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import type { TestProject } from 'vitest/node';
import {
  SERVER_IDENTITY_SQL,
  assertNotProductionServer,
  assertSafeTestDbUrl,
  resolveTestDbUrl,
  seedSchemaOf,
  type ServerIdentity,
} from './guard';

/**
 * db 프로젝트의 전역 준비. 테스트 파일들보다 먼저 한 번 돈다.
 *
 *   1. 주소를 가드에 통과시킨다 (13306·원격·`home` 거절)
 *   2. 테스트 DB를 지우고 다시 만든 뒤 migrations/*.sql 을 순서대로 적용한다
 *      (scripts/migrate.mjs와 같은 방식 - multipleStatements, UTC 세션)
 *   3. 마이그레이션이 끝난 상태를 `<db>_seed` 스키마에 떠 둔다.
 *      테스트마다 이것으로 되돌린다(tests/db/reset.ts)
 *
 * 컨테이너가 안 떠 있으면 로컬에서는 db 테스트를 건너뛴다. CI에서는 실패한다 -
 * CI에서 조용히 건너뛰면 커버리지만 떨어지고 아무도 모른다.
 */

declare module 'vitest' {
  export interface ProvidedContext {
    /** 가드를 통과하고 마이그레이션까지 끝난 테스트 DB 주소. 못 붙었으면 null */
    testDbUrl: string | null;
  }
}

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));

export default async function setup(project: TestProject) {
  const db = assertSafeTestDbUrl(resolveTestDbUrl(process.env));

  let conn: mysql.Connection;
  try {
    conn = await mysql.createConnection({
      host: db.host,
      port: db.port,
      user: db.user,
      password: db.password,
      multipleStatements: true,
      timezone: 'Z',
      connectTimeout: 5000,
    });
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    if (process.env.CI) {
      throw new Error(`CI에서 테스트 DB에 붙지 못했습니다: ${why}`);
    }
    console.warn(
      `\n[db] 테스트 DB(${db.host}:${db.port})에 붙지 못해 db 테스트를 건너뜁니다: ${why}\n` +
        '     npm run test:db:up 으로 컨테이너를 띄우고 다시 돌리세요.\n',
    );
    project.provide('testDbUrl', null);
    return;
  }

  // 주소가 안전해 보여도 붙은 서버가 RDS면 아무것도 지우기 전에 멈춘다
  try {
    const [who] = await conn.query<(mysql.RowDataPacket & ServerIdentity)[]>(SERVER_IDENTITY_SQL);
    assertNotProductionServer(who[0]);
  } catch (err) {
    await conn.end();
    throw err;
  }

  // 실행마다 따로 DB를 만든다. 여러 사람(에이전트)이 같은 컨테이너에 동시에 돌리면
  // 한쪽의 DROP이 다른 쪽 테스트 도중에 스키마를 날린다. 이름에 pid를 붙여 피한다
  const runUrl = new URL(db.url);
  runUrl.pathname = `/${db.database}_${process.pid}`;
  const run = assertSafeTestDbUrl(runUrl.href);
  const seed = seedSchemaOf(run.database);
  try {
    await conn.query("SET time_zone = '+00:00'");
    await conn.query(`DROP DATABASE IF EXISTS \`${run.database}\``);
    await conn.query(`DROP DATABASE IF EXISTS \`${seed}\``);
    await conn.query(
      `CREATE DATABASE \`${run.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
    );
    await conn.query(
      `CREATE DATABASE \`${seed}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
    );
    await conn.query(`USE \`${run.database}\``);

    await conn.query(`
      CREATE TABLE schema_migration (
        version    VARCHAR(50) NOT NULL,
        applied_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (version)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);

    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const sql = await readFile(join(MIGRATIONS_DIR, file), 'utf8');
      try {
        await conn.query(sql);
      } catch (err) {
        throw new Error(`${file} 적용 실패: ${err instanceof Error ? err.message : err}`);
      }
      await conn.query('INSERT INTO schema_migration (version) VALUES (?)', [
        file.replace(/\.sql$/, ''),
      ]);
    }

    // 마이그레이션 직후 상태를 떠 둔다. CREATE TABLE ... LIKE 는 FK를 복사하지 않아
    // 스냅샷 쪽은 순서 없이 채워도 된다
    const [tables] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT table_name AS t FROM information_schema.tables
        WHERE table_schema = ? AND table_type = 'BASE TABLE'`,
      [run.database],
    );
    for (const { t } of tables) {
      await conn.query(`CREATE TABLE \`${seed}\`.\`${t}\` LIKE \`${run.database}\`.\`${t}\``);
      await conn.query(
        `INSERT INTO \`${seed}\`.\`${t}\` SELECT * FROM \`${run.database}\`.\`${t}\``,
      );
    }
  } finally {
    await conn.end();
  }

  project.provide('testDbUrl', run.url);

  // 끝나면 이 실행의 DB 둘을 지운다
  return async () => {
    const c = await mysql.createConnection({
      host: run.host,
      port: run.port,
      user: run.user,
      password: run.password,
    });
    try {
      await c.query(`DROP DATABASE IF EXISTS \`${run.database}\``);
      await c.query(`DROP DATABASE IF EXISTS \`${seed}\``);
    } finally {
      await c.end();
    }
  };
}
