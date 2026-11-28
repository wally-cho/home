import 'server-only';
import mysql from 'mysql2/promise';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';

// ORM 없음. 쿼리는 직접 쓰고, 행 타입은 lib/types.ts 한 곳에서 관리한다.

export type SqlParam = string | number | boolean | Date | null;

/** 풀이든 트랜잭션 커넥션이든 같은 모양. 읽기·쓰기 함수는 이것을 받는다 */
export interface Db {
  /** SELECT 전용. 호출부에서 행 타입을 명시한다 */
  query<T>(sql: string, params?: SqlParam[]): Promise<T[]>;
  /** 한 행만 기대할 때. 없으면 null */
  queryOne<T>(sql: string, params?: SqlParam[]): Promise<T | null>;
  /** INSERT / UPDATE / DELETE */
  execute(sql: string, params?: SqlParam[]): Promise<ResultSetHeader>;
  /**
   * 여러 행 INSERT. 텍스트 프로토콜로 `VALUES ?` 하나에 2차원 배열을 펼친다.
   * 준비된 문장이 아니라서 행 수마다 서버에 statement가 쌓이지 않는다
   * (`max_prepared_stmt_count`는 tium과 공유하는 전역값이다).
   */
  insertMany(sql: string, rows: SqlParam[][]): Promise<ResultSetHeader>;
}

declare global {
  // 개발 중 HMR로 모듈이 다시 평가돼도 풀이 새로 생기지 않게 한다
  var __homePool: mysql.Pool | undefined;
}

function createPool(): mysql.Pool {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL이 없습니다. .env.local을 확인하고, SSH 터널이 열려 있는지 보세요:\n' +
        '  npm run tunnel',
    );
  }

  return mysql.createPool({
    uri: url,
    connectionLimit: 5,
    waitForConnections: true,
    timezone: 'Z',
    supportBigNumbers: true,
    bigNumberStrings: false,
    // DATE는 문자열로 받는다. Date로 변환되면 timezone:'Z' 때문에 UTC 자정이 되고,
    // 어디선가 로컬로 포맷할 때 날짜가 하루 밀린다. occurred_on은 끝까지 문자열이다.
    dateStrings: ['DATE'],
    charset: 'utf8mb4_0900_ai_ci',
    // 커넥션마다 서버 쪽 준비된 문장을 캐시한다. 상한이 없으면 SQL 텍스트 종류만큼 쌓인다
    maxPreparedStatements: 64,
  });
}

function withUtcSession(p: mysql.Pool): mysql.Pool {
  // RDS 서버 타임존이 Asia/Seoul이라 NOW()가 KST를 준다.
  // 세션 타임존도 UTC로 맞춰야 CURRENT_TIMESTAMP 기본값과 읽기가 9시간 어긋나지 않는다.
  // 트랜잭션 커넥션도 같은 풀에서 나오므로 여기서 함께 맞춰진다.
  p.on('connection', (conn) => {
    conn.query("SET time_zone = '+00:00'");
  });
  return p;
}

/**
 * 풀은 첫 쿼리 때 만든다.
 *
 * 모듈 로드 시점에 만들면 `next build`가 라우트 설정을 수집하면서 이 파일을 평가할 때
 * DATABASE_URL이 없어 빌드가 깨진다. CI와 Docker 빌드에는 그 값이 없고, 있을 이유도 없다.
 */
export function getPool(): mysql.Pool {
  if (!global.__homePool) {
    global.__homePool = withUtcSession(createPool());
  }
  return global.__homePool;
}

type Conn = mysql.Pool | mysql.PoolConnection | mysql.Connection;

/** 커넥션이나 풀을 Db로 감싼다. 테스트가 직접 연 커넥션을 넘길 때도 쓴다 */
export function dbOf(c: Conn | (() => Conn)): Db {
  const get = typeof c === 'function' ? c : () => c;
  const self: Db = {
    async query<T>(sql: string, params?: SqlParam[]) {
      const [rows] = await get().execute<RowDataPacket[]>(sql, params);
      return rows as T[];
    },
    async queryOne<T>(sql: string, params?: SqlParam[]) {
      const rows = await self.query<T>(sql, params);
      return rows[0] ?? null;
    },
    async execute(sql: string, params?: SqlParam[]) {
      const [result] = await get().execute<ResultSetHeader>(sql, params);
      return result;
    },
    async insertMany(sql: string, rows: SqlParam[][]) {
      const [result] = await get().query<ResultSetHeader>(sql, [rows]);
      return result;
    },
  };
  return self;
}

/** 풀 기반 기본값. 풀은 여전히 첫 쿼리 때 만든다(getPool을 넘기고 부르지 않는다) */
export const db: Db = dbOf(getPool);

export const query: Db['query'] = (sql, params) => db.query(sql, params);
export const queryOne: Db['queryOne'] = (sql, params) => db.queryOne(sql, params);
export const execute: Db['execute'] = (sql, params) => db.execute(sql, params);

/**
 * 한 커넥션에서 BEGIN ... COMMIT. 예외면 ROLLBACK하고 다시 던진다.
 *
 * 여러 문장 쓰기는 전부 이 안에서 한다. 풀의 execute는 문장마다 아무 커넥션이나 집어
 * autocommit으로 돌기 때문에, 중간에 실패하면 데이터가 반쯤 남는다.
 *
 * 교착(1213)이면 한 번만 다시 돈다. 그래서 fn은 다시 돌아도 같은 결과여야 한다.
 * **fn 안에서 fetch와 revalidatePath를 부르지 않는다** - 바깥 호출은 커넥션을 수 초
 * 붙잡고 풀은 다섯 개뿐이다.
 */
export async function transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      const out = await fn(dbOf(conn));
      await conn.commit();
      return out;
    } catch (err) {
      await conn.rollback().catch(() => {});
      if (attempt === 0 && (err as { errno?: number }).errno === 1213) continue;
      throw err;
    } finally {
      conn.release();
    }
  }
}

/** 테스트 teardown용. 풀을 닫고 전역을 비운다 */
export async function closePool(): Promise<void> {
  const p = global.__homePool;
  global.__homePool = undefined;
  await p?.end();
}

/** 부부가 같은 가계부를 본다. 사용자별로 쪼개지 않는다 */
export const BOOK_ID = 1;
