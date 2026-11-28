import { describe, inject } from 'vitest';
import type mysql from 'mysql2/promise';
import { sql } from './reset';

/** 테스트 DB가 없으면(컨테이너를 안 띄웠으면) 통째로 건너뛴다. CI에서는 global-setup이 먼저 실패한다 */
export const describeDb = inject('testDbUrl') ? describe : describe.skip;

function url(): string {
  const u = inject('testDbUrl');
  if (!u) throw new Error('테스트 DB가 없습니다');
  return u;
}

/** 앱 코드를 거치지 않고 DB를 직접 본다. 기대값을 구현과 독립적으로 확인하는 용도다 */
export function q<T = mysql.RowDataPacket>(statement: string, params: unknown[] = []) {
  return sql<T>(url(), statement, params);
}

/** INSERT 하고 새 id를 돌려받는다 */
export async function insert(statement: string, params: unknown[] = []): Promise<number> {
  const res = (await sql(url(), statement, params)) as unknown as { insertId: number };
  return Number(res.insertId);
}

export async function one<T = mysql.RowDataPacket>(statement: string, params: unknown[] = []) {
  const rows = await q<T>(statement, params);
  return rows[0];
}

/** 이름으로 id를 찾는다. 시드의 id를 숫자로 박아두면 마이그레이션 순서가 바뀔 때 깨진다 */
export async function idOf(table: string, name: string): Promise<number> {
  const row = await one<{ id: number }>(`SELECT id FROM \`${table}\` WHERE name = ?`, [name]);
  if (!row) throw new Error(`${table}에 ${name}이 없습니다`);
  return Number(row.id);
}

/** 시드에서 그룹 하나에 항목 하나뿐인 그룹(주택청약 등)의 항목 id */
export async function itemIdOf(groupName: string, itemName: string | null): Promise<number> {
  const row = await one<{ id: number }>(
    `SELECT i.id FROM plan_item i JOIN plan_group g ON g.id = i.group_id
      WHERE g.name = ? AND ${itemName === null ? 'i.name IS NULL' : 'i.name = ?'}`,
    itemName === null ? [groupName] : [groupName, itemName],
  );
  if (!row) throw new Error(`${groupName}/${itemName} 항목이 없습니다`);
  return Number(row.id);
}
