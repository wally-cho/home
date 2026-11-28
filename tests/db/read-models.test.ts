import { expect, it } from 'vitest';
import { categoryOrder, getEntries, usageByCategory } from '@/lib/entries';
import { getCategories, getMethods, getVisibleCategories } from '@/lib/categories';
import { getLoans } from '@/lib/loans';
import { describeDb, idOf, insert, q } from './helpers';

async function addEntry(
  category: string,
  amount: number,
  on: string,
  extra: { deleted?: boolean; method?: string; memo?: string } = {},
) {
  return insert(
    `INSERT INTO entry (category_id, method_id, amount, occurred_on, memo, deleted_at)
     VALUES (?, ?, ?, ?, ?, ${extra.deleted ? 'NOW()' : 'NULL'})`,
    [
      await idOf('category', category),
      extra.method ? await idOf('method', extra.method) : null,
      amount,
      on,
      extra.memo ?? null,
    ],
  );
}

describeDb('categories and methods after migrations', () => {
  it('has the seven categories of 003 in input order with 기타 last', async () => {
    expect((await getCategories()).map((c) => c.name)).toEqual([
      '식비',
      '카페·간식',
      '장보기',
      '교통',
      '문화·여가',
      '생활·미용',
      '기타',
    ]);
  });

  it('marks only 기타 as the fallback', async () => {
    const fb = (await getCategories()).filter((c) => c.is_fallback);
    expect(fb.map((c) => c.name)).toEqual(['기타']);
  });

  it('hides hidden categories from the input grid', async () => {
    await q(`UPDATE category SET hidden_at = NOW() WHERE name = '교통'`);
    expect((await getVisibleCategories()).map((c) => c.name)).not.toContain('교통');
    expect((await getCategories()).map((c) => c.name)).toContain('교통');
  });

  it('lists payment methods from 002 and 005 in sort order', async () => {
    expect((await getMethods()).map((m) => m.name)).toEqual([
      '신한 신용',
      '현금',
      '국민',
      '기업',
      '수협',
      '신한은행',
      '삼성카드',
    ]);
  });
});

describeDb('getEntries', () => {
  it('returns only that month, newest day first then newest id', async () => {
    await addEntry('식비', 1000, '2026-08-31');
    const a = await addEntry('식비', 2000, '2026-09-01');
    const b = await addEntry('교통', 3000, '2026-09-01');
    const c = await addEntry('장보기', 4000, '2026-09-30');
    await addEntry('식비', 5000, '2026-10-01');
    expect((await getEntries('2026-09')).map((e) => e.id)).toEqual([c, b, a]);
  });

  it('includes the last day of February in a leap year', async () => {
    await addEntry('식비', 1000, '2028-02-29');
    expect(await getEntries('2028-02')).toHaveLength(1);
  });

  it('leaves out soft-deleted entries', async () => {
    await addEntry('식비', 1000, '2026-09-02', { deleted: true });
    expect(await getEntries('2026-09')).toEqual([]);
  });

  it('joins the category and method names and keeps the date as a string', async () => {
    await addEntry('카페·간식', 4500, '2026-09-03', { method: '수협', memo: '라떼' });
    const [e] = await getEntries('2026-09');
    expect(e).toMatchObject({
      amount: 4500,
      occurred_on: '2026-09-03',
      memo: '라떼',
      category_name: '카페·간식',
      method_name: '수협',
    });
  });

  it('allows an entry without a payment method', async () => {
    await addEntry('식비', 1000, '2026-09-03');
    const [e] = await getEntries('2026-09');
    expect(e.method_id).toBeNull();
    expect(e.method_name).toBeNull();
  });
});

describeDb('categoryOrder', () => {
  it('lists categories by most recently used entry first', async () => {
    await addEntry('교통', 1000, '2026-09-01');
    await addEntry('식비', 1000, '2026-09-01');
    await addEntry('장보기', 1000, '2026-08-01');
    const ids = await Promise.all(['장보기', '식비', '교통'].map((n) => idOf('category', n)));
    expect(await categoryOrder()).toEqual(ids);
  });

  it('ignores deleted entries', async () => {
    await addEntry('교통', 1000, '2026-09-01');
    await addEntry('식비', 1000, '2026-09-01', { deleted: true });
    expect(await categoryOrder()).toEqual([await idOf('category', '교통')]);
  });
});

describeDb('usageByCategory', () => {
  it('sums the month per category without deleted entries', async () => {
    await addEntry('식비', 8_500, '2026-09-01');
    await addEntry('식비', 12_000, '2026-09-20');
    await addEntry('식비', 99_000, '2026-09-21', { deleted: true });
    await addEntry('식비', 7_000, '2026-10-01');
    await addEntry('교통', 1_250, '2026-09-05');
    const usage = await usageByCategory('2026-09');
    expect(usage.get(await idOf('category', '식비'))).toBe(20_500);
    expect(usage.get(await idOf('category', '교통'))).toBe(1_250);
    expect(usage.size).toBe(2);
  });
});

describeDb('getLoans', () => {
  async function schedule(loanName: string, rows: [number, string, number, number][]) {
    const id = await idOf('loan', loanName);
    for (const [seq, ym, total, balance] of rows) {
      await q(
        `INSERT INTO loan_schedule (loan_id, seq, ym, due_date, total, principal, interest, balance)
         VALUES (?, ?, ?, ?, ?, 0, 0, ?)`,
        [id, seq, ym, `${ym}-08`, total, balance],
      );
    }
  }

  it('shows a loan without a schedule as flat with its own monthly interest and balance', async () => {
    const [credit] = await getLoans('2026-09');
    expect(credit).toMatchObject({
      name: '신용대출',
      flat: true,
      thisMonth: 120_000,
      nextMonth: null,
      balance: 30_000_000,
      count: 0,
      endYm: null,
      rows: [],
    });
  });

  it('reads this and next month from the bank schedule and the balance after this month', async () => {
    await schedule('아낌e보금자리론', [
      [1, '2026-08', 370_000, 100_000_000],
      [2, '2026-09', 370_434, 99_800_000],
      [3, '2026-10', 370_868, 99_600_000],
    ]);
    const loan = (await getLoans('2026-09')).find((l) => l.name === '아낌e보금자리론')!;
    expect(loan).toMatchObject({
      flat: false,
      thisMonth: 370_434,
      nextMonth: 370_868,
      balance: 99_800_000,
      count: 3,
      endYm: '2026-10',
    });
  });

  it('returns only the schedule rows around the month (three back, three ahead)', async () => {
    const rows: [number, string, number, number][] = [];
    for (let i = 1; i <= 12; i++) rows.push([i, `2026-${String(i).padStart(2, '0')}`, 1000 + i, 0]);
    await schedule('내집마련디딤돌', rows);
    const loan = (await getLoans('2026-06')).find((l) => l.name === '내집마련디딤돌')!;
    expect(loan.rows.map((r) => r.ym)).toEqual([
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
    ]);
  });

  it('has no balance before the schedule starts', async () => {
    await schedule('아낌e보금자리론', [[1, '2026-08', 370_000, 100_000_000]]);
    const loan = (await getLoans('2026-01')).find((l) => l.name === '아낌e보금자리론')!;
    expect(loan.balance).toBeNull();
    expect(loan.thisMonth).toBeNull();
  });

  it('shows null monthly and balance for a flat loan that has neither', async () => {
    await q(`UPDATE loan SET monthly = NULL, balance = NULL WHERE name = '신용대출'`);
    const [credit] = await getLoans('2026-09');
    expect(credit.thisMonth).toBeNull();
    expect(credit.balance).toBeNull();
  });
});
