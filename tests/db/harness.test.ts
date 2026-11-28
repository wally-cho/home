import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { query } from '@/lib/db';
import { describeDb, one, q } from './helpers';

// 하네스 자체를 확인한다. 이게 깨지면 나머지 db 테스트의 결과를 믿을 수 없다

describeDb('test database harness', () => {
  it('points the app pool at the guarded test database, never the production tunnel', () => {
    const u = new URL(process.env.DATABASE_URL!);
    expect(u.port).not.toBe('13306');
    expect(u.pathname).not.toBe('/home');
    expect(['127.0.0.1', 'localhost']).toContain(u.hostname);
  });

  it('applies every migration file in order', async () => {
    const files = readdirSync(new URL('../../migrations/', import.meta.url))
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((f) => f.replace(/\.sql$/, ''));
    const rows = await q<{ version: string }>(
      'SELECT version FROM schema_migration ORDER BY version',
    );
    expect(files.length).toBeGreaterThanOrEqual(8);
    expect(rows.map((r) => r.version)).toEqual(files);
  });

  it('runs app queries through lib/db with an UTC session', async () => {
    const [row] = await query<{ tz: string }>('SELECT @@session.time_zone AS tz');
    expect(row.tz).toBe('+00:00');
  });

  it('reads DATE columns as strings so days never shift', async () => {
    await q(
      `INSERT INTO entry (category_id, amount, occurred_on) VALUES ((SELECT id FROM category WHERE name='식비'), 1000, '2026-09-01')`,
    );
    const [row] = await query<{ d: unknown }>('SELECT occurred_on AS d FROM entry');
    expect(row.d).toBe('2026-09-01');
  });
});

describeDb('reset between tests', () => {
  // 두 테스트가 순서대로 돈다. 첫 테스트에서 넣은 행이 둘째 테스트에서 보이면 안 된다
  it('starts from the seed and can write', async () => {
    await q(`INSERT INTO method (name, sort_order) VALUES ('임시', 999)`);
    expect((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM method WHERE name='임시'`)).n).toBe(
      1,
    );
  });

  it('does not see rows written by the previous test', async () => {
    expect((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM method WHERE name='임시'`)).n).toBe(
      0,
    );
    expect((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM plan_item`)).n).toBe(21);
  });
});

describe('when the container is down', () => {
  it('db suites are skipped rather than pointed anywhere else', () => {
    if (process.env.DATABASE_URL) {
      expect(new URL(process.env.DATABASE_URL).port).not.toBe('13306');
    } else {
      expect(process.env.DATABASE_URL).toBeUndefined();
    }
  });
});
