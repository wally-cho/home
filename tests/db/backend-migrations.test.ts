import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import mysql from 'mysql2/promise';
import { assertSafeTestDbUrl } from './guard';
import { CAL_COLORS } from '@/lib/calendar';
import { describeDb, idOf, itemIdOf, one, q } from './helpers';

/**
 * 009~022가 실제로 막는가, 그리고 되돌리고 다시 걸 수 있는가.
 *
 * 제약 검사는 하네스 DB(마이그레이션이 다 걸린 상태)에서 한다. 되돌리기와 018·019의
 * 멈춤 장치는 스키마를 바꾸므로 따로 만든 `<db>_mig` 스키마에서 한다 - 다른 테스트
 * 파일이 쓰는 스키마를 건드리지 않는다.
 */

const DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));

async function rejects(statement: string, params: unknown[], errno: number) {
  await expect(q(statement, params)).rejects.toMatchObject({ errno });
}

describeDb('constraints from 009-012', () => {
  it('plan_item: pay day 1..32, YYYY-MM months, start before end, no negative amount', async () => {
    const id = await itemIdOf('주택청약', null);
    await rejects(`UPDATE plan_item SET pay_day = 33 WHERE id = ?`, [id], 3819);
    await rejects(`UPDATE plan_item SET pay_day = 0 WHERE id = ?`, [id], 3819);
    await rejects(`UPDATE plan_item SET start_ym = '2026-8' WHERE id = ?`, [id], 3819);
    await rejects(`UPDATE plan_item SET end_ym = '2026-13' WHERE id = ?`, [id], 3819);
    await rejects(
      `UPDATE plan_item SET start_ym = '2026-09', end_ym = '2026-01' WHERE id = ?`,
      [id],
      3819,
    );
    await rejects(`UPDATE plan_item SET amount = -1 WHERE id = ?`, [id], 3819);
    // 통과해야 하는 것: 말일(32), 열린 종료월, 0원
    await q(
      `UPDATE plan_item SET pay_day = 32, start_ym = '2026-09', end_ym = NULL, amount = 0 WHERE id = ?`,
      [id],
    );
    expect(
      await one(`SELECT pay_day, start_ym, end_ym, amount FROM plan_item WHERE id = ?`, [id]),
    ).toEqual({
      pay_day: 32,
      start_ym: '2026-09',
      end_ym: null,
      amount: 0,
    });
  });

  it('plan_amount: no negative amount and no malformed month', async () => {
    const id = await itemIdOf('주택청약', null);
    await rejects(
      `INSERT INTO plan_amount (item_id, from_ym, amount) VALUES (?, '2026-13', 1)`,
      [id],
      3819,
    );
    await rejects(
      `INSERT INTO plan_amount (item_id, from_ym, amount) VALUES (?, '2026-09', -1)`,
      [id],
      3819,
    );
  });

  it('plan_override: an override must skip or carry an amount', async () => {
    const id = await itemIdOf('주택청약', null);
    await rejects(
      `INSERT INTO plan_override (item_id, ym, amount, skipped) VALUES (?, '2026-09', NULL, 0)`,
      [id],
      3819,
    );
    await rejects(
      `INSERT INTO plan_override (item_id, ym, amount, skipped) VALUES (?, '2026-9', 1, 0)`,
      [id],
      3819,
    );
    await rejects(
      `INSERT INTO plan_override (item_id, ym, amount, skipped) VALUES (?, '2026-09', -5, 0)`,
      [id],
      3819,
    );
    await q(
      `INSERT INTO plan_override (item_id, ym, amount, skipped) VALUES (?, '2026-09', NULL, 1)`,
      [id],
    );
  });

  it('plan_group: only one variable group per book, archived ones included', async () => {
    const other = await idOf('plan_group', '여행적금');
    await rejects(`UPDATE plan_group SET is_variable = 1 WHERE id = ?`, [other], 1062);
    await rejects(
      `INSERT INTO plan_group (book_id, kind, name, is_variable, archived_at) VALUES (1, 'expense', '둘째', 1, NOW())`,
      [],
      1062,
    );
    // 다른 book은 따로 센다
    await q(
      `INSERT INTO plan_group (book_id, kind, name, is_variable) VALUES (2, 'expense', '남의 유동', 1)`,
    );
  });

  it('category.hue: 0..7 only, one fallback per book, default 6 for code that does not know it', async () => {
    const id = await idOf('category', '식비');
    await rejects(`UPDATE category SET hue = 8 WHERE id = ?`, [id], 3819);
    await rejects(
      `INSERT INTO category (book_id, name, sort_order, is_fallback) VALUES (1, '기타2', 998, 1)`,
      [],
      1062,
    );
    await q(`INSERT INTO category (book_id, name, sort_order) VALUES (1, '옛코드', 70)`);
    expect(await one(`SELECT hue FROM category WHERE name = '옛코드'`)).toEqual({ hue: 6 });
    // 다른 book의 기타는 따로 센다
    await q(
      `INSERT INTO category (book_id, name, sort_order, is_fallback) VALUES (2, '기타', 999, 1)`,
    );
  });

  it('member: hue 0..5 (person colors), a name, one row per person per book', async () => {
    await rejects(`INSERT INTO member (kakao_id, name, hue) VALUES ('1', 'a', 6)`, [], 3819);
    await rejects(`INSERT INTO member (kakao_id, name) VALUES ('1', '  ')`, [], 3819);
    await q(`INSERT INTO member (kakao_id, name) VALUES ('1', 'a')`);
    await rejects(`INSERT INTO member (kakao_id, name) VALUES ('1', 'b')`, [], 1062);
  });

  it('todo: only the three repeat shapes, a title, done_at and done_by together', async () => {
    for (const r of ['yearly', 'weekly:7', 'monthly:0', 'monthly:33', 'daily '])
      await rejects(`INSERT INTO todo (title, repeat_rule) VALUES ('t', ?)`, [r], 3819);
    for (const r of ['daily', 'weekly:0', 'monthly:32'])
      await q(`INSERT INTO todo (title, repeat_rule) VALUES ('t', ?)`, [r]);
    await rejects(`INSERT INTO todo (title) VALUES ('  ')`, [], 3819);
    await rejects(`INSERT INTO todo (title, done_at) VALUES ('t', NOW())`, [], 3819);
    await rejects(`INSERT INTO todo (title, done_by) VALUES ('t', '111')`, [], 3819);
  });

  it('todo: deleting the next occurrence clears next_id on the one that made it', async () => {
    const b = (await q(`INSERT INTO todo (title) VALUES ('다음 회차')`)) as unknown as {
      insertId: number;
    };
    const a = (await q(`INSERT INTO todo (title, next_id) VALUES ('끝낸 회차', ?)`, [
      b.insertId,
    ])) as unknown as {
      insertId: number;
    };
    await q(`DELETE FROM todo WHERE id = ?`, [b.insertId]);
    expect(await one(`SELECT next_id FROM todo WHERE id = ?`, [a.insertId])).toEqual({
      next_id: null,
    });
  });

  it('area_pref keys on book and slug', async () => {
    await q(`INSERT INTO area_pref (slug, sort_order) VALUES ('wallet', 10)`);
    await rejects(`INSERT INTO area_pref (slug, sort_order) VALUES ('wallet', 20)`, [], 1062);
    expect(await one(`SELECT book_id, hidden FROM area_pref WHERE slug = 'wallet'`)).toEqual({
      book_id: 1,
      hidden: 0,
    });
  });

  it('020 moves the old calendar colors to the new palette by position and keeps custom ones', async () => {
    await q(
      `INSERT INTO calendar_source (book_id, owner, provider, account, color, sort_order) VALUES
         (1, 'a', 'google', 'a', '#5b8def', 0), (1, 'b', 'naver', 'b', '#C98BA0', 10),
         (1, 'c', 'google', 'c', '#7a9e7e', 20), (1, 'd', 'google', 'd', '#c9a227', 30),
         (1, 'e', 'google', 'e', '#123456', 40)`,
    );
    const sql = await readFile(join(DIR, '020_calendar_colors.sql'), 'utf8');
    await q(sql);
    await q(sql); // 다시 돌려도 같다
    expect(
      (await q<{ color: string }>(`SELECT color FROM calendar_source ORDER BY sort_order`)).map(
        (r) => r.color,
      ),
    ).toEqual([...CAL_COLORS, '#123456']);
  });

  it('018 and 019 removed the dead columns', async () => {
    const cols = await q<{ c: string }>(
      `SELECT CONCAT(table_name, '.', column_name) AS c FROM information_schema.columns
        WHERE table_schema = DATABASE() AND (table_name, column_name) IN
              (('plan_item', 'method_id'), ('plan_override', 'memo'), ('plan_group', 'method_id'))`,
    );
    expect(cols.map((r) => r.c)).toEqual(['plan_group.method_id']);
  });
});

describeDb('rolling back and re-applying, and the 018/019 guards', () => {
  let conn: mysql.Connection;
  let files: string[];
  const run = async (file: string) => conn.query(await readFile(join(DIR, file), 'utf8'));
  const has = async (table: string, column: string) => {
    const [rows] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`,
      [table, column],
    );
    return rows.length > 0;
  };
  const checks = async () => {
    const [rows] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT constraint_name AS n FROM information_schema.table_constraints
        WHERE table_schema = DATABASE() AND constraint_type IN ('CHECK', 'UNIQUE')
          AND (constraint_name LIKE 'ck\\_%' OR constraint_name = 'uk_group_variable')
        ORDER BY constraint_name`,
    );
    return rows.map((r) => String(r.n));
  };

  beforeAll(async () => {
    const db = assertSafeTestDbUrl(inject('testDbUrl')!);
    const name = `${db.database}_mig`;
    conn = await mysql.createConnection({
      host: db.host,
      port: db.port,
      user: db.user,
      password: db.password,
      multipleStatements: true,
      timezone: 'Z',
    });
    await conn.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await conn.query(
      `CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
    );
    await conn.query(`USE \`${name}\``);
    await conn.query("SET time_zone = '+00:00'");
    await conn.query(
      `CREATE TABLE schema_migration (version VARCHAR(50) NOT NULL PRIMARY KEY,
         applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
    );
    files = (await readdir(DIR)).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      if (f >= '018') break; // 018·019는 아래에서 멈춤 장치와 함께 건다
      await run(f);
    }
  });

  afterAll(async () => {
    if (!conn) return;
    const [[row]] = await conn.query<mysql.RowDataPacket[]>('SELECT DATABASE() AS d');
    await conn.query(`DROP DATABASE IF EXISTS \`${row.d}\``);
    await conn.end();
  });

  it('removes 009-012 with the documented statements and applies them again', async () => {
    const all = [
      'ck_amount_amount',
      'ck_amount_from_ym',
      'ck_category_hue',
      'ck_entry_amount',
      'ck_item_amount',
      'ck_item_end_ym',
      'ck_item_pay_day',
      'ck_item_range',
      'ck_item_start_ym',
      'ck_ovr_amount',
      'ck_ovr_meaning',
      'ck_ovr_ym',
      'uk_group_variable',
    ];
    expect(await checks()).toEqual(all);
    await conn.query(`
      ALTER TABLE plan_group    DROP INDEX uk_group_variable;
      ALTER TABLE plan_override DROP CHECK ck_ovr_amount, DROP CHECK ck_ovr_ym, DROP CHECK ck_ovr_meaning;
      ALTER TABLE plan_amount   DROP CHECK ck_amount_amount, DROP CHECK ck_amount_from_ym;
      ALTER TABLE plan_item     DROP CHECK ck_item_amount, DROP CHECK ck_item_pay_day,
                                DROP CHECK ck_item_start_ym, DROP CHECK ck_item_end_ym, DROP CHECK ck_item_range;`);
    expect(await checks()).toEqual(['ck_category_hue', 'ck_entry_amount']);
    for (const f of files.filter((x) => x >= '009' && x < '013')) await run(f);
    expect(await checks()).toEqual(all);
  });

  it('fails a CHECK migration atomically when an old row breaks it', async () => {
    await conn.query(`ALTER TABLE plan_item DROP CHECK ck_item_amount, DROP CHECK ck_item_pay_day,
                        DROP CHECK ck_item_start_ym, DROP CHECK ck_item_end_ym, DROP CHECK ck_item_range`);
    await conn.query(`UPDATE plan_item SET pay_day = 40 WHERE name = '핸드폰'`);
    await expect(run('009_plan_item_checks.sql')).rejects.toMatchObject({ errno: 3819 });
    expect((await checks()).filter((c) => c.startsWith('ck_item'))).toEqual([]);
    await conn.query(`UPDATE plan_item SET pay_day = 11 WHERE name = '핸드폰'`);
    await run('009_plan_item_checks.sql');
    expect((await checks()).filter((c) => c.startsWith('ck_item'))).toHaveLength(5);
  });

  it('018 stops without changing anything while plan_item.method_id holds a value, then drops it', async () => {
    await conn.query(
      `UPDATE plan_item SET method_id = (SELECT MIN(id) FROM method) WHERE name = '핸드폰'`,
    );
    await expect(run('018_drop_item_method.sql')).rejects.toThrow('018 중단');
    expect(await has('plan_item', 'method_id')).toBe(true);
    await conn.query(`UPDATE plan_item SET method_id = NULL`);
    await run('018_drop_item_method.sql');
    expect(await has('plan_item', 'method_id')).toBe(false);
    // 수단은 이제 plan_item과 묶이지 않는다
    const [fks] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT constraint_name FROM information_schema.referential_constraints
        WHERE constraint_schema = DATABASE() AND constraint_name = 'fk_item_method'`,
    );
    expect(fks).toEqual([]);
  });

  it('019 stops without changing anything while plan_override.memo holds a value, then drops it', async () => {
    const [[it]] = await conn.query<mysql.RowDataPacket[]>(`SELECT MIN(id) AS id FROM plan_item`);
    await conn.query(
      `INSERT INTO plan_override (item_id, ym, skipped, memo) VALUES (?, '2026-09', 1, '메모')`,
      [it.id],
    );
    await expect(run('019_drop_override_memo.sql')).rejects.toThrow('019 중단');
    expect(await has('plan_override', 'memo')).toBe(true);
    await conn.query(`UPDATE plan_override SET memo = NULL`);
    await run('019_drop_override_memo.sql');
    expect(await has('plan_override', 'memo')).toBe(false);
    const [[row]] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM plan_override`,
    );
    expect(Number(row.n)).toBe(1);
  });

  it('016 fills hues by sort order, skipping 6, and is safe to run again', async () => {
    await run('016_category_hue_fill.sql');
    const [rows] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT hue, is_fallback FROM category ORDER BY is_fallback, hidden_at IS NOT NULL, sort_order, id`,
    );
    expect(rows.map((r) => r.hue)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('infra/rollback-redesign.sql brings back the dropped columns without losing rows, twice in a row', async () => {
    const counts = async () => {
      const [r] = await conn.query<mysql.RowDataPacket[]>(
        `SELECT (SELECT COUNT(*) FROM plan_item) AS i, (SELECT COUNT(*) FROM plan_override) AS o,
                (SELECT COUNT(*) FROM category) AS c, (SELECT COUNT(*) FROM entry) AS e`,
      );
      return r[0];
    };
    const before = await counts();
    const rollback = await readFile(
      fileURLToPath(new URL('../../infra/rollback-redesign.sql', import.meta.url)),
      'utf8',
    );
    await conn.query(rollback);
    await conn.query(rollback);
    expect(await has('plan_item', 'method_id')).toBe(true);
    expect(await has('plan_override', 'memo')).toBe(true);
    expect(await counts()).toEqual(before);
    // 옛 getPlan이 하던 조인과 읽기가 돈다
    await conn.query(
      `SELECT im.name, COALESCE(o.memo, i.memo) FROM plan_item i
         LEFT JOIN method im ON im.id = i.method_id
         LEFT JOIN plan_override o ON o.item_id = i.id`,
    );
    const [mig] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT version FROM schema_migration WHERE version LIKE '018%' OR version LIKE '019%'`,
    );
    expect(mig).toEqual([]);
    // 새 이미지를 다시 배포하면 018·019가 다시 돈다
    await run('018_drop_item_method.sql');
    await run('019_drop_override_memo.sql');
    expect(await has('plan_item', 'method_id')).toBe(false);
    expect(await counts()).toEqual(before);
  });
});

describeDb('scripts/migrate.mjs --until (deploy order)', () => {
  const exec = promisify(execFile);
  const script = fileURLToPath(new URL('../../scripts/migrate.mjs', import.meta.url));
  let admin: mysql.Connection;
  let url: string;
  let name: string;

  const migrate = (...args: string[]) =>
    exec(process.execPath, [script, ...args], { env: { ...process.env, DATABASE_URL: url } });

  beforeAll(async () => {
    const db = assertSafeTestDbUrl(inject('testDbUrl')!);
    name = `${db.database}_runner`;
    url = `mysql://${encodeURIComponent(db.user)}:${encodeURIComponent(db.password)}@${db.host}:${db.port}/${name}`;
    admin = await mysql.createConnection({
      host: db.host,
      port: db.port,
      user: db.user,
      password: db.password,
    });
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await admin.query(
      `CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
    );
  });

  afterAll(async () => {
    if (!admin) return;
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await admin.end();
  });

  const applied = async () => {
    const [rows] = await admin.query<mysql.RowDataPacket[]>(
      `SELECT version FROM \`${name}\`.schema_migration ORDER BY version`,
    );
    return rows.map((r) => String(r.version));
  };
  const hasColumn = async (table: string, column: string) => {
    const [rows] = await admin.query<mysql.RowDataPacket[]>(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND column_name = ?`,
      [name, table, column],
    );
    return rows.length > 0;
  };

  it('applies up to 017 and holds back 018/019, which run on the next plain migrate', async () => {
    const first = await migrate('--until', '017');
    expect(first.stdout).toContain('남겨둠: 018_drop_item_method.sql, 019_drop_override_memo.sql');
    expect((await applied()).at(-1)).toBe('017_area_pref');
    expect(await applied()).not.toContain('018_drop_item_method');
    // 옛 이미지가 읽는 칸이 그대로다 - 이 상태에서 옛 이미지가 돈다
    expect(await hasColumn('plan_item', 'method_id')).toBe(true);
    expect(await hasColumn('category', 'hue')).toBe(true);

    await migrate();
    expect(await applied()).toEqual(
      expect.arrayContaining(['018_drop_item_method', '019_drop_override_memo']),
    );
    expect(await hasColumn('plan_item', 'method_id')).toBe(false);
  });

  it('refuses --until without a version', async () => {
    await expect(migrate('--until')).rejects.toMatchObject({ code: 1 });
  });
});
