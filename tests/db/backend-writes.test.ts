import { expect, it } from 'vitest';
import { db, transaction, type Db } from '@/lib/db';
import {
  deleteOverride,
  removeMethod,
  reorder,
  setItemSkipped,
  writeItem,
  writeItemAmount,
  METHOD_IN_USE,
} from '@/lib/writes';
import { disconnectSource, upsertSource } from '@/lib/calendar';
import { InputError } from '@/lib/validate';
import { describeDb, idOf, itemIdOf, one, q } from './helpers';

/**
 * lib/writes.ts를 액션 없이 직접 부른다. 기대값은 DB를 직접 읽어서 본다.
 */

async function order(table: 'method' | 'category'): Promise<string[]> {
  const only = table === 'category' ? 'WHERE is_fallback = 0' : '';
  return (
    await q<{ name: string }>(`SELECT name FROM ${table} ${only} ORDER BY sort_order, id`)
  ).map((r) => r.name);
}

async function insertId(statement: string, params: unknown[] = []): Promise<number> {
  const r = (await q(statement, params)) as unknown as { insertId: number };
  return Number(r.insertId);
}

describeDb('reorder', () => {
  it('moves a method even when it shares its sort_order with its neighbour', async () => {
    // 옛 방식(sort_order < ? 로 이웃 찾기)은 이 둘을 영원히 못 바꿨다
    await q(`UPDATE method SET sort_order = 20 WHERE name IN ('신한 신용', '현금')`);
    const before = await order('method');
    const second = await idOf('method', before[1]);
    await transaction((tx) => reorder(tx, 'method', second, -1));
    const after = await order('method');
    expect(after.slice(0, 2)).toEqual([before[1], before[0]]);
    expect(after.slice(2)).toEqual(before.slice(2));
  });

  it('renumbers the list 10, 20, 30 and so heals duplicated values', async () => {
    await q(`UPDATE method SET sort_order = 10`);
    const before = await order('method');
    await transaction(async (tx) => reorder(tx, 'method', await idOf('method', before[0]), 1));
    const rows = await q<{ sort_order: number }>(
      `SELECT sort_order FROM method ORDER BY sort_order`,
    );
    expect(rows.map((r) => r.sort_order)).toEqual(rows.map((_, i) => (i + 1) * 10));
    expect((await order('method')).slice(0, 2)).toEqual([before[1], before[0]]);
  });

  it('moves a category down past an equal neighbour and leaves 기타 at 999', async () => {
    // 003의 장보기(30)와 교통(40)을 같은 값으로 만든다
    await q(`UPDATE category SET sort_order = 30 WHERE name IN ('장보기', '교통')`);
    const before = await order('category');
    expect(before.slice(2, 4).sort()).toEqual(['교통', '장보기'].sort());
    await transaction(async (tx) => reorder(tx, 'category', await idOf('category', before[2]), 1));
    const after = await order('category');
    expect(after.slice(2, 4)).toEqual([before[3], before[2]]);
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
    expect(await one(`SELECT sort_order FROM category WHERE is_fallback = 1`)).toEqual({
      sort_order: 999,
    });
  });

  it('does nothing at the ends, for 기타, or for an unknown id', async () => {
    const methods = await order('method');
    const cats = await order('category');
    await transaction(async (tx) => {
      await reorder(tx, 'method', await idOf('method', methods[0]), -1);
      await reorder(tx, 'method', await idOf('method', methods.at(-1)!), 1);
      await reorder(tx, 'category', await idOf('category', '기타'), -1);
      await reorder(tx, 'method', 999_999, 1);
    });
    expect(await order('method')).toEqual(methods);
    expect(await order('category')).toEqual(cats);
  });
});

describeDb('removeMethod', () => {
  async function newMethod(): Promise<number> {
    return insertId(`INSERT INTO method (book_id, name, sort_order) VALUES (1, '안쓰는카드', 900)`);
  }

  it('deletes a method nobody uses', async () => {
    const id = await newMethod();
    await transaction((tx) => removeMethod(tx, id));
    expect(await one(`SELECT id FROM method WHERE id = ?`, [id])).toBeUndefined();
  });

  it('refuses a method that only a soft-deleted entry uses, with a Korean reason', async () => {
    const id = await newMethod();
    await q(
      `INSERT INTO entry (book_id, category_id, method_id, amount, occurred_on, created_by, deleted_at)
       VALUES (1, ?, ?, 1000, '2026-09-01', 't', NOW())`,
      [await idOf('category', '식비'), id],
    );
    const err = await transaction((tx) => removeMethod(tx, id)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InputError);
    expect((err as Error).message).toBe(METHOD_IN_USE);
    expect(await one(`SELECT id FROM method WHERE id = ?`, [id])).toEqual({ id });
  });

  it('refuses a method a group uses', async () => {
    await expect(
      transaction(async (tx) => removeMethod(tx, await idOf('method', '수협'))),
    ).rejects.toThrow(METHOD_IN_USE);
  });

  it('turns a foreign key refusal that slipped past the count into the same reason', async () => {
    const id = await newMethod();
    await q(
      `INSERT INTO entry (book_id, category_id, method_id, amount, occurred_on, created_by)
       VALUES (1, ?, ?, 1000, '2026-09-01', 't')`,
      [await idOf('category', '식비'), id],
    );
    // 세는 사이에 기록이 붙은 경쟁을 흉내 낸다: 세기만 0으로 답한다
    const blindCount = (tx: Db): Db => ({
      ...tx,
      queryOne: (sql, p) =>
        sql.includes('COUNT(*)') ? Promise.resolve({ n: 0 } as never) : tx.queryOne(sql, p),
    });
    await expect(transaction((tx) => removeMethod(blindCount(tx), id))).rejects.toThrow(
      METHOD_IN_USE,
    );
  });

  it('does nothing for a method of another book', async () => {
    const id = await insertId(
      `INSERT INTO method (book_id, name, sort_order) VALUES (2, '남의카드', 10)`,
    );
    await transaction((tx) => removeMethod(tx, id));
    expect(await one(`SELECT id FROM method WHERE id = ?`, [id])).toEqual({ id });
  });
});

describeDb('book scope of plan writes', () => {
  async function foreignItem(): Promise<number> {
    const g = await insertId(
      `INSERT INTO plan_group (book_id, kind, name, sort_order) VALUES (2, 'expense', '남의그룹', 10)`,
    );
    return insertId(
      `INSERT INTO plan_item (book_id, group_id, name, amount, sort_order) VALUES (2, ?, '남의항목', 1000, 10)`,
      [g],
    );
  }

  it('leaves an item of another book alone', async () => {
    const id = await foreignItem();
    await transaction(async (tx) => {
      await writeItemAmount(tx, id, '2026-09', 5);
      await setItemSkipped(tx, id, '2026-09');
      await deleteOverride(tx, id, '2026-09');
    });
    expect(await q(`SELECT * FROM plan_amount WHERE item_id = ?`, [id])).toEqual([]);
    expect(await q(`SELECT * FROM plan_override WHERE item_id = ?`, [id])).toEqual([]);
  });

  it('refuses to add an item to a group of another book', async () => {
    const g = await insertId(
      `INSERT INTO plan_group (book_id, kind, name, sort_order) VALUES (2, 'expense', '남의그룹', 10)`,
    );
    await expect(transaction((tx) => writeItem(tx, item({ groupId: g })))).rejects.toBeInstanceOf(
      InputError,
    );
    expect(await q(`SELECT id FROM plan_item WHERE group_id = ?`, [g])).toEqual([]);
  });

  it('refuses a loan that is not in this book', async () => {
    const groupId = await idOf('plan_group', '주택청약');
    await expect(
      transaction((tx) => writeItem(tx, item({ groupId, loanId: 999_999 }))),
    ).rejects.toThrow('대출을 찾을 수 없습니다');
  });

  it('writes a new item and its first amount together', async () => {
    const groupId = await idOf('plan_group', '주택청약');
    const id = await transaction((tx) =>
      writeItem(tx, item({ groupId, name: '청약2', amount: 30_000 })),
    );
    expect(await one(`SELECT name, amount FROM plan_item WHERE id = ?`, [id])).toEqual({
      name: '청약2',
      amount: 30_000,
    });
    expect(await q(`SELECT from_ym, amount FROM plan_amount WHERE item_id = ?`, [id])).toEqual([
      { from_ym: '2026-09', amount: 30_000 },
    ]);
  });

  it('keeps the amount change and the override removal together', async () => {
    const id = await itemIdOf('주택청약', null);
    await q(`INSERT INTO plan_override (item_id, ym, amount) VALUES (?, '2026-09', 1)`, [id]);
    await expect(
      transaction(async (tx) => {
        await writeItemAmount(tx, id, '2026-09', 50_000);
        throw new Error('after');
      }),
    ).rejects.toThrow('after');
    expect(await q(`SELECT amount FROM plan_override WHERE item_id = ?`, [id])).toEqual([
      { amount: 1 },
    ]);
    expect(
      await q(`SELECT * FROM plan_amount WHERE item_id = ? AND from_ym = '2026-09'`, [id]),
    ).toEqual([]);
  });
});

function item(over: Partial<Parameters<typeof writeItem>[1]>): Parameters<typeof writeItem>[1] {
  return {
    id: null,
    groupId: 0,
    name: '새 항목',
    amount: 10_000,
    payDay: null,
    startYm: null,
    endYm: null,
    memo: null,
    accrues: false,
    loanId: null,
    onlyThisMonth: false,
    ym: '2026-09',
    ...over,
  };
}

describeDb('calendar source writes', () => {
  it('disconnect does not touch the events of a source in another book', async () => {
    const s = await insertId(
      `INSERT INTO calendar_source (book_id, owner, provider, account, credential, color, sort_order)
       VALUES (2, '남', 'google', 'x@y', 'tok', '#5b8def', 0)`,
    );
    await q(
      `INSERT INTO calendar_event (source_id, uid, title, starts_on, ends_on) VALUES (?, 'u', 't', '2026-09-01', '2026-09-01')`,
      [s],
    );
    await transaction((tx) => disconnectSource(tx, s));
    expect(await q(`SELECT uid FROM calendar_event WHERE source_id = ?`, [s])).toEqual([
      { uid: 'u' },
    ]);
    expect(await one(`SELECT credential FROM calendar_source WHERE id = ?`, [s])).toEqual({
      credential: 'tok',
    });
  });

  it('upsertSource finds an existing row by account and keeps its name', async () => {
    const a = await transaction((tx) =>
      upsertSource(tx, { provider: 'naver', account: 'wife', owner: '아내', credential: 'c1' }),
    );
    await q(`UPDATE calendar_source SET owner = '나래', archived_at = NOW() WHERE id = ?`, [a]);
    const b = await transaction((tx) =>
      upsertSource(tx, { provider: 'naver', account: 'wife', owner: '다른이름', credential: 'c2' }),
    );
    expect(b).toBe(a);
    expect(
      await one(`SELECT owner, credential, archived_at FROM calendar_source WHERE id = ?`, [a]),
    ).toEqual({
      owner: '나래',
      credential: 'c2',
      archived_at: null,
    });
    expect(await db.queryOne(`SELECT COUNT(*) AS n FROM calendar_source`)).toEqual({ n: 1 });
  });
});
