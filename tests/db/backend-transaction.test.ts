import { expect, it } from 'vitest';
import { db, transaction, type Db } from '@/lib/db';
import { writeGroup } from '@/lib/writes';
import { replaceEvents } from '@/lib/calendar';
import { describeDb, idOf, one, q } from './helpers';

/**
 * transaction()이 정말 한 커넥션에서 묶이고, 실패하면 아무것도 남기지 않는가.
 * 결과는 앱 풀이 아니라 하네스 커넥션(q)으로 직접 읽는다.
 */

/** 주어진 SQL 조각을 만나면 터지는 Db. 여러 문장 쓰기의 중간 실패를 흉내 낸다 */
function failOn(tx: Db, fragment: string): Db {
  const boom = (sql: string) => {
    if (sql.includes(fragment))
      throw Object.assign(new Error(`boom: ${fragment}`), { errno: 9999 });
  };
  return {
    query: (sql, p) => (boom(sql), tx.query(sql, p)),
    queryOne: (sql, p) => (boom(sql), tx.queryOne(sql, p)),
    execute: (sql, p) => (boom(sql), tx.execute(sql, p)),
    insertMany: (sql, rows) => (boom(sql), tx.insertMany(sql, rows)),
  };
}

async function variableGroups() {
  return q<{ name: string }>(`SELECT name FROM plan_group WHERE is_variable = 1`);
}

describeDb('transaction()', () => {
  it('commits every statement together and returns the value', async () => {
    const id = await transaction(async (tx) => {
      const r = await tx.execute(
        `INSERT INTO method (book_id, name, sort_order) VALUES (1, '테스트', 500)`,
      );
      await tx.execute(`UPDATE method SET sort_order = 501 WHERE id = ?`, [r.insertId]);
      return r.insertId;
    });
    expect(await one(`SELECT name, sort_order FROM method WHERE id = ?`, [id])).toEqual({
      name: '테스트',
      sort_order: 501,
    });
  });

  it('rolls back the earlier statements when a later one fails', async () => {
    await expect(
      transaction(async (tx) => {
        await tx.execute(
          `INSERT INTO method (book_id, name, sort_order) VALUES (1, '남으면안됨', 500)`,
        );
        // uk_method 위반
        await tx.execute(`INSERT INTO method (book_id, name, sort_order) VALUES (1, '수협', 501)`);
      }),
    ).rejects.toMatchObject({ errno: 1062 });
    expect(await q(`SELECT id FROM method WHERE name = '남으면안됨'`)).toEqual([]);
  });

  it('sees its own uncommitted writes, which others do not see until commit', async () => {
    await transaction(async (tx) => {
      await tx.execute(`UPDATE method SET name = '바뀜' WHERE name = '수협'`);
      expect(await tx.queryOne(`SELECT name FROM method WHERE name = '바뀜'`)).toEqual({
        name: '바뀜',
      });
      expect(await one(`SELECT name FROM method WHERE name = '바뀜'`)).toBeUndefined();
    });
    expect(await one(`SELECT name FROM method WHERE name = '바뀜'`)).toEqual({ name: '바뀜' });
  });

  it('runs a deadlocked body once more, and only once', async () => {
    let calls = 0;
    const out = await transaction(async (tx) => {
      calls++;
      await tx.execute(`INSERT INTO method (book_id, name, sort_order) VALUES (1, ?, 500)`, [
        `시도${calls}`,
      ]);
      if (calls === 1) throw Object.assign(new Error('Deadlock found'), { errno: 1213 });
      return 'ok';
    });
    expect(out).toBe('ok');
    expect(calls).toBe(2);
    // 첫 시도는 롤백됐다
    expect((await q(`SELECT name FROM method WHERE name LIKE '시도%'`)).map((r) => r.name)).toEqual(
      ['시도2'],
    );

    let again = 0;
    await expect(
      transaction(async () => {
        again++;
        throw Object.assign(new Error('Deadlock found'), { errno: 1213 });
      }),
    ).rejects.toThrow('Deadlock');
    expect(again).toBe(2);
  });

  it('gives the connection back to the pool even after failures', async () => {
    // 풀은 다섯 개다. 반납하지 않으면 여섯 번째에서 멈춘다
    for (let i = 0; i < 8; i++) {
      await expect(transaction(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    }
    expect(await db.queryOne(`SELECT 1 AS ok`)).toEqual({ ok: 1 });
  });

  it('insertMany expands a two-dimensional array into one multi-row INSERT', async () => {
    const r = await db.insertMany(`INSERT INTO method (book_id, name, sort_order) VALUES ?`, [
      [1, '가', 501],
      [1, '나', 502],
    ]);
    expect(r.affectedRows).toBe(2);
    expect(
      (await q(`SELECT name FROM method WHERE sort_order > 500 ORDER BY sort_order`)).map(
        (x) => x.name,
      ),
    ).toEqual(['가', '나']);
  });
});

describeDb('writeGroup is all or nothing', () => {
  it('keeps the old variable group when creating a new variable group fails half way', async () => {
    const before = await variableGroups();
    const groups = Number((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM plan_group`)).n);
    // 전부 내리기와 그룹 INSERT는 지나가고, 빈 항목 INSERT에서 터진다
    await expect(
      transaction((tx) =>
        writeGroup(failOn(tx, 'INSERT INTO plan_item'), {
          id: null,
          name: '새 유동',
          methodId: null,
          isVariable: true,
          kind: 'expense',
        }),
      ),
    ).rejects.toThrow('boom');
    expect(await variableGroups()).toEqual(before);
    expect(before).toEqual([{ name: '생활비 유동' }]);
    expect(Number((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM plan_group`)).n)).toBe(
      groups,
    );
  });

  it('keeps the old variable group when the method does not exist', async () => {
    await expect(
      transaction((tx) =>
        writeGroup(tx, {
          id: null,
          name: '새 유동',
          methodId: 999_999,
          isVariable: true,
          kind: 'expense',
        }),
      ),
    ).rejects.toMatchObject({ errno: 1452 });
    expect(await variableGroups()).toEqual([{ name: '생활비 유동' }]);
  });

  it('moves the variable flag to an existing group in one go', async () => {
    const id = await idOf('plan_group', '여행적금');
    await transaction((tx) =>
      writeGroup(tx, { id, name: '여행적금', methodId: null, isVariable: true, kind: 'expense' }),
    );
    expect(await variableGroups()).toEqual([{ name: '여행적금' }]);
  });
});

describeDb('replaceEvents is all or nothing', () => {
  async function source(): Promise<number> {
    const r = (await q(
      `INSERT INTO calendar_source (book_id, owner, provider, account, credential, color, sort_order,
                                    synced_at, synced_year)
       VALUES (1, '나', 'google', 'me@x', 'tok', '#5b8def', 0, '2026-01-01 00:00:00', '2026')`,
    )) as unknown as { insertId: number };
    const id = Number(r.insertId);
    await q(
      `INSERT INTO calendar_event (source_id, uid, title, starts_on, ends_on) VALUES (?, 'old', '옛 일정', '2026-03-01', '2026-03-01')`,
      [id],
    );
    return id;
  }

  const ev = (uid: string, starts_on: string, ends_on = starts_on) => ({
    uid,
    title: uid,
    starts_on,
    ends_on,
    starts_at: null,
    ends_at: null,
    location: null,
  });

  it('keeps the previous events and sync time when the insert fails', async () => {
    const id = await source();
    await expect(
      transaction((tx) =>
        replaceEvents(
          failOn(tx, 'INSERT INTO calendar_event'),
          id,
          [ev('new', '2026-04-01')],
          '2026',
          null,
        ),
      ),
    ).rejects.toThrow('boom');
    expect(await q(`SELECT uid FROM calendar_event WHERE source_id = ?`, [id])).toEqual([
      { uid: 'old' },
    ]);
    expect(
      await one(`SELECT synced_year, sync_error FROM calendar_source WHERE id = ?`, [id]),
    ).toEqual({
      synced_year: '2026',
      sync_error: null,
    });
  });

  it('replaces everything, de-duplicates a repeated uid and clamps an end before the start', async () => {
    const id = await source();
    const many = Array.from({ length: 450 }, (_, i) => ev(`e${i}`, '2027-01-01'));
    await transaction((tx) =>
      replaceEvents(
        tx,
        id,
        [
          ...many,
          ev('dup', '2027-02-01'),
          ev('dup', '2027-02-02'),
          ev('back', '2027-03-05', '2027-03-01'),
        ],
        '2027',
        '반복 1건',
      ),
    );
    expect(
      Number(
        (
          await one<{ n: number }>(`SELECT COUNT(*) AS n FROM calendar_event WHERE source_id = ?`, [
            id,
          ])
        ).n,
      ),
    ).toBe(452);
    expect(await one(`SELECT starts_on FROM calendar_event WHERE uid = 'dup'`)).toEqual({
      starts_on: '2027-02-02',
    });
    expect(await one(`SELECT starts_on, ends_on FROM calendar_event WHERE uid = 'back'`)).toEqual({
      starts_on: '2027-03-05',
      ends_on: '2027-03-05',
    });
    expect(
      await one(`SELECT synced_year, sync_error FROM calendar_source WHERE id = ?`, [id]),
    ).toEqual({
      synced_year: '2027',
      sync_error: '반복 1건',
    });
  });
});
