import mysql from 'mysql2/promise';
import {
  SERVER_IDENTITY_SQL,
  assertNotProductionServer,
  assertSafeTestDbUrl,
  seedSchemaOf,
  type ServerIdentity,
} from './guard';

/**
 * 테스트 DB를 마이그레이션 직후 상태(002 시드 포함)로 되돌린다.
 *
 * TRUNCATE 대신 DELETE를 쓴다. 행이 몇십 개뿐이라 DELETE가 훨씬 빠르고(TRUNCATE는
 * 테이블을 다시 만든다), AUTO_INCREMENT가 계속 올라가도 테스트는 insertId만 쓴다.
 */

let conn: mysql.Connection | null = null;
let tables: string[] | null = null;

async function connection(url: string): Promise<mysql.Connection> {
  if (conn) return conn;
  const db = assertSafeTestDbUrl(url);
  conn = await mysql.createConnection({
    host: db.host,
    port: db.port,
    user: db.user,
    password: db.password,
    database: db.database,
    multipleStatements: true,
    timezone: 'Z',
    dateStrings: ['DATE'],
  });
  // 테스트마다 지우고 다시 채우는 커넥션이다. 여기서도 서버를 한 번 더 확인한다
  const [who] = await conn.query<(mysql.RowDataPacket & ServerIdentity)[]>(SERVER_IDENTITY_SQL);
  try {
    assertNotProductionServer(who[0]);
  } catch (err) {
    await conn.end();
    conn = null;
    throw err;
  }
  await conn.query("SET time_zone = '+00:00'");
  return conn;
}

export async function resetDb(url: string): Promise<void> {
  const db = assertSafeTestDbUrl(url);
  const seed = seedSchemaOf(db.database);
  const c = await connection(url);
  if (!tables) {
    const [rows] = await c.query<mysql.RowDataPacket[]>(
      `SELECT table_name AS t FROM information_schema.tables
        WHERE table_schema = ? AND table_type = 'BASE TABLE'`,
      [seed],
    );
    tables = rows.map((r) => String(r.t));
  }
  const sql = [
    'SET FOREIGN_KEY_CHECKS = 0',
    ...tables.flatMap((t) => [
      `DELETE FROM \`${t}\``,
      `INSERT INTO \`${t}\` SELECT * FROM \`${seed}\`.\`${t}\``,
    ]),
    'SET FOREIGN_KEY_CHECKS = 1',
  ].join(';\n');
  await c.query(sql);
}

/** 테스트에서 상태를 직접 보거나 미리 깔 때 쓴다. 앱 풀과 따로 논다 */
export async function sql<T = mysql.RowDataPacket>(
  url: string,
  statement: string,
  params: unknown[] = [],
): Promise<T[]> {
  const c = await connection(url);
  const [rows] = await c.query(statement, params);
  return rows as T[];
}

export async function closeResetConnection(): Promise<void> {
  if (conn) await conn.end();
  conn = null;
  tables = null;
}
