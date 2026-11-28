import { afterEach, expect, it, vi } from 'vitest';
import { getPlan, totalsOf } from '@/lib/plan';
import type { PlanGroup, PlanItem } from '@/lib/types';
import { describeDb, idOf, itemIdOf, q } from './helpers';

/**
 * 기대값은 002_seed.sql을 손으로 더한 값이다(만원).
 *   수입   월급 500
 *   지출   원리금 12+37+78 = 127
 *          생활비 고정 2.01+5.6+2.7+4.4+40+12.91+3+0.8 = 71.42
 *          현금 20+4+100 = 124 (대출상환은 2026-06부터)
 *          주택청약 2 · 여행적금 30 · 경조사비 40 · 용돈 40+0 · 생활비 유동 80
 *          합계 514.42 -> 잔액 -14.42
 */

afterEach(() => {
  vi.useRealTimers();
});

function findItem(groups: PlanGroup[], name: string): PlanItem {
  for (const g of groups) for (const i of g.items) if (i.name === name) return i;
  throw new Error(`${name} 없음`);
}

function findGroup(groups: PlanGroup[], name: string): PlanGroup {
  const g = groups.find((x) => x.name === name);
  if (!g) throw new Error(`${name} 없음`);
  return g;
}

function setToday(ymd: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${ymd}T03:00:00Z`));
}

describeDb('getPlan with the seed', () => {
  it('matches the seed check: expense 5,144,200 and balance -144,200', async () => {
    const t = totalsOf(await getPlan('2026-08'));
    expect(t).toEqual({
      income: 5_000_000,
      expense: 5_144_200,
      budget: 800_000,
      balance: -144_200,
    });
  });

  it('returns the nine groups in sort order with their item counts', async () => {
    const groups = await getPlan('2026-08');
    expect(groups.map((g) => [g.name, g.items.length])).toEqual([
      ['월급', 1],
      ['원리금', 3],
      ['생활비 고정', 8],
      ['현금', 3],
      ['주택청약', 1],
      ['여행적금', 1],
      ['경조사비', 1],
      ['용돈', 2],
      ['생활비 유동', 1],
    ]);
  });

  it('sums each group, e.g. fixed living costs to 714,200', async () => {
    expect(findGroup(await getPlan('2026-08'), '생활비 고정').sum).toBe(714_200);
  });

  it('carries the group payment method and marks only the variable group', async () => {
    const groups = await getPlan('2026-08');
    expect(findGroup(groups, '생활비 고정').method).toBe('신한 신용');
    expect(groups.filter((g) => g.isVariable).map((g) => g.name)).toEqual(['생활비 유동']);
  });

  it('keeps a zero-won placeholder item', async () => {
    expect(findGroup(await getPlan('2026-08'), '용돈').items.map((i) => i.amount)).toEqual([400_000, 0]);
  });

  it('leaves out an item before its start month', async () => {
    const groups = await getPlan('2026-05');
    expect(groups.flatMap((g) => g.items).some((i) => i.name === '대출상환')).toBe(false);
    expect(totalsOf(groups).expense).toBe(4_144_200);
  });

  it('leaves out an item after its end month', async () => {
    await q(`UPDATE plan_item SET end_ym = '2026-07' WHERE name = '넷플릭스'`);
    expect(findGroup(await getPlan('2026-07'), '생활비 고정').items.map((i) => i.name)).toContain(
      '넷플릭스',
    );
    expect(
      findGroup(await getPlan('2026-08'), '생활비 고정').items.map((i) => i.name),
    ).not.toContain('넷플릭스');
  });

  it('leaves out archived items and archived groups', async () => {
    await q(`UPDATE plan_item SET archived_at = NOW() WHERE name = '쿠팡'`);
    await q(`UPDATE plan_group SET archived_at = NOW() WHERE name = '경조사비'`);
    const groups = await getPlan('2026-08');
    expect(groups.map((g) => g.name)).not.toContain('경조사비');
    expect(findGroup(groups, '생활비 고정').sum).toBe(714_200 - 8_000);
  });

  it('suggests the bank schedule amount for that month on a loan item', async () => {
    const loan = await idOf('loan', '아낌e보금자리론');
    await q(
      `INSERT INTO loan_schedule (loan_id, seq, ym, due_date, total, principal, interest, balance)
       VALUES (?, 36, '2026-08', '2026-08-08', 351234, 200000, 151234, 90000000),
              (?, 37, '2026-09', '2026-09-08', 367325, 200500, 166825, 89799500)`,
      [loan, loan],
    );
    expect(findItem(await getPlan('2026-08'), '아낌e보금자리론').loanSuggestion).toBe(351_234);
    expect(findItem(await getPlan('2026-09'), '아낌e보금자리론').loanSuggestion).toBe(367_325);
    expect(findItem(await getPlan('2026-09'), '내집마련디딤돌').loanSuggestion).toBeNull();
  });
});

describeDb('getPlan amount precedence', () => {
  // 그 달의 '이 달만' 예외 > 그 달까지의 최신 변경값(plan_amount) > 최초 금액(plan_item.amount)

  it('uses the original amount before any change', async () => {
    const phone = await itemIdOf('생활비 고정', '핸드폰');
    await q(`INSERT INTO plan_amount (item_id, from_ym, amount) VALUES (?, '2026-09', 60000)`, [
      phone,
    ]);
    expect(findItem(await getPlan('2026-08'), '핸드폰').amount).toBe(56_000);
  });

  it('applies a change from its month onwards', async () => {
    const phone = await itemIdOf('생활비 고정', '핸드폰');
    await q(`INSERT INTO plan_amount (item_id, from_ym, amount) VALUES (?, '2026-09', 60000)`, [
      phone,
    ]);
    expect(findItem(await getPlan('2026-09'), '핸드폰').amount).toBe(60_000);
    expect(findItem(await getPlan('2027-03'), '핸드폰').amount).toBe(60_000);
  });

  it('uses the latest change at or before the month when there are several', async () => {
    const phone = await itemIdOf('생활비 고정', '핸드폰');
    await q(
      `INSERT INTO plan_amount (item_id, from_ym, amount) VALUES (?, '2026-09', 60000), (?, '2026-11', 70000)`,
      [phone, phone],
    );
    expect(findItem(await getPlan('2026-10'), '핸드폰').amount).toBe(60_000);
    expect(findItem(await getPlan('2026-11'), '핸드폰').amount).toBe(70_000);
  });

  it('lets a this-month-only override beat the changes for that month only', async () => {
    const phone = await itemIdOf('생활비 고정', '핸드폰');
    await q(`INSERT INTO plan_amount (item_id, from_ym, amount) VALUES (?, '2026-09', 60000)`, [
      phone,
    ]);
    await q(`INSERT INTO plan_override (item_id, ym, amount) VALUES (?, '2026-10', 1000)`, [phone]);
    const oct = findItem(await getPlan('2026-10'), '핸드폰');
    expect(oct).toMatchObject({
      amount: 1_000,
      overridden: true,
      baseAmount: 56_000,
      memo: '폰, 유튜브',
    });
    expect(findItem(await getPlan('2026-11'), '핸드폰')).toMatchObject({
      amount: 60_000,
      overridden: false,
    });
  });

  it('counts a skipped item as zero in that month and in the group sum', async () => {
    const phone = await itemIdOf('생활비 고정', '핸드폰');
    await q(`INSERT INTO plan_override (item_id, ym, skipped) VALUES (?, '2026-08', 1)`, [phone]);
    const groups = await getPlan('2026-08');
    expect(findItem(groups, '핸드폰')).toMatchObject({ amount: 0, skipped: true });
    expect(findGroup(groups, '생활비 고정').sum).toBe(714_200 - 56_000);
  });
});

describeDb('accrual of savings items', () => {
  // 대출상환: 2026-06부터 매달 100만 적립. "2026-08 기준 300"

  it('adds each month from the start month through this month', async () => {
    setToday('2026-08-15');
    expect(findItem(await getPlan('2026-08'), '대출상환').accrued).toBe(3_000_000);
  });

  it('is independent of the month being viewed - it always counts to today', async () => {
    setToday('2026-08-15');
    expect(findItem(await getPlan('2026-12'), '대출상환').accrued).toBe(3_000_000);
  });

  it('uses the amount in force in each month after a change', async () => {
    setToday('2026-08-15');
    const id = await itemIdOf('현금', '대출상환');
    await q(`INSERT INTO plan_amount (item_id, from_ym, amount) VALUES (?, '2026-08', 1500000)`, [
      id,
    ]);
    // 6월 100 + 7월 100 + 8월 150
    expect(findItem(await getPlan('2026-08'), '대출상환').accrued).toBe(3_500_000);
  });

  it('leaves out a skipped month', async () => {
    setToday('2026-08-15');
    const id = await itemIdOf('현금', '대출상환');
    await q(`INSERT INTO plan_override (item_id, ym, skipped) VALUES (?, '2026-07', 1)`, [id]);
    expect(findItem(await getPlan('2026-08'), '대출상환').accrued).toBe(2_000_000);
  });

  it('uses a this-month-only amount for that month', async () => {
    setToday('2026-08-15');
    const id = await itemIdOf('현금', '대출상환');
    await q(`INSERT INTO plan_override (item_id, ym, amount) VALUES (?, '2026-07', 500000)`, [id]);
    expect(findItem(await getPlan('2026-08'), '대출상환').accrued).toBe(2_500_000);
  });

  it('stops at the end month', async () => {
    setToday('2026-12-01');
    await q(`UPDATE plan_item SET end_ym = '2026-07' WHERE name = '대출상환'`);
    expect(findItem(await getPlan('2026-07'), '대출상환').accrued).toBe(2_000_000);
  });

  it('is zero before the start month', async () => {
    setToday('2026-05-20');
    expect(findItem(await getPlan('2026-08'), '대출상환').accrued).toBe(0);
  });

  it('is zero for an accruing item without a start month', async () => {
    setToday('2026-08-15');
    await q(`UPDATE plan_item SET accrues = 1 WHERE name = '가족여행'`);
    expect(findItem(await getPlan('2026-08'), '가족여행').accrued).toBe(0);
  });

  it('is zero for items that do not accrue', async () => {
    setToday('2026-08-15');
    expect(findItem(await getPlan('2026-08'), '가족여행').accrued).toBe(0);
  });
});
