import { afterEach, expect, it, vi } from 'vitest';
import { getGroupMethods, getPlan } from '@/lib/plan';
import { getLoanOptions, getLoans, type LoanView } from '@/lib/loans';
import { shiftYm } from '@/lib/month';
import type { PlanGroup } from '@/lib/types';
import { legacyGetLoans, legacyGetPlan } from './backend-legacy';
import { describeDb, idOf, itemIdOf, q } from './helpers';

/**
 * 새 getPlan(병렬 두 쿼리 + 순수 fold)과 새 getLoans(두 쿼리)가 개편 전 구현과 같은 결과를
 * 내는가. 시드에 금액 변경·이 달만 예외·건너뛰기·적립·종료월·상환표를 얹고 여러 달을 비교한다.
 * IN (?) 0행 함정이나 플레이스홀더 순서가 어긋나면 결과가 달라져서 여기서 걸린다.
 */

afterEach(() => {
  vi.useRealTimers();
});

function setToday(ym: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${ym}-15T03:00:00Z`));
}

/** 옛 구현은 항목마다 쓰이지 않던 `methodId: null`을 붙였다. 그것만 걷고 비교한다 */
/** 비교에서 걷는 값: 옛 구현의 methodId(null 고정)와 새 구현의 regularAmount */
function withoutItemMethod(groups: PlanGroup[]) {
  return groups.map((g) => ({
    ...g,
    items: g.items.map((i) => {
      const rest: Partial<typeof i & { methodId: null }> = { ...i };
      delete rest.methodId;
      // 평소 금액(regularAmount)은 개편 뒤에 생긴 값이다
      delete rest.regularAmount;
      return rest;
    }),
  }));
}

/** 최초 원금은 새로 생긴 값이라 옛 구현과 비교할 때 걷는다 */
function withoutPrincipal(loans: LoanView[]) {
  return loans.map((l) => {
    const rest: Partial<LoanView> = { ...l };
    delete rest.originalPrincipal;
    return rest;
  });
}

async function fixtures() {
  const 청약 = await itemIdOf('주택청약', null);
  const 핸드폰 = await idOf('plan_item', '핸드폰');
  const 대출상환 = await idOf('plan_item', '대출상환');
  const 가족여행 = await idOf('plan_item', '가족여행');
  const 넷플릭스 = await idOf('plan_item', '넷플릭스');
  await q(
    `INSERT INTO plan_amount (item_id, from_ym, amount) VALUES
       (?, '2026-07', 30000), (?, '2026-10', 40000),
       (?, '2026-09', 60000),
       (?, '2026-08', 1200000), (?, '2027-01', 800000)`,
    [청약, 청약, 핸드폰, 대출상환, 대출상환],
  );
  await q(
    `INSERT INTO plan_override (item_id, ym, amount, skipped) VALUES
       (?, '2026-09', 55000, 0), (?, '2026-11', NULL, 1),
       (?, '2026-09', NULL, 1), (?, '2026-10', 900000, 0)`,
    [청약, 청약, 대출상환, 대출상환],
  );
  // 적립 항목 하나 더, 종료월 있는 것
  await q(
    `UPDATE plan_item SET accrues = 1, start_ym = '2026-03', end_ym = '2026-10' WHERE id = ?`,
    [가족여행],
  );
  // 끝난 항목과 아카이브된 항목
  await q(`UPDATE plan_item SET end_ym = '2026-09' WHERE id = ?`, [넷플릭스]);
  await q(`UPDATE plan_item SET archived_at = NOW() WHERE id = ?`, [핸드폰]);
  // 상환표
  const loan = await idOf('loan', '아낌e보금자리론');
  for (let i = 0; i < 14; i++) {
    const ym = shiftYm('2026-05', i);
    await q(
      `INSERT INTO loan_schedule (loan_id, seq, ym, due_date, total, principal, interest, balance)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        loan,
        30 + i,
        ym,
        `${ym}-08`,
        370_000 + i * 434,
        120_000 + i,
        250_000 + i * 433,
        90_000_000 - i * 120_000,
      ],
    );
  }
}

describeDb('new read models equal the 817ef01 ones', () => {
  it('getPlan gives the same groups and items month by month, with accruals', async () => {
    await fixtures();
    for (const now of ['2026-06', '2026-09', '2027-02']) {
      setToday(now);
      for (let ym = '2026-01'; ym <= '2027-06'; ym = shiftYm(ym, 1)) {
        const legacy = withoutItemMethod(await legacyGetPlan(ym));
        expect(withoutItemMethod(await getPlan(ym, { nowYm: now })), `${ym} as of ${now}`).toEqual(
          legacy,
        );
        // nowYm 없이 부르면 오늘(가짜 시계)로 센다
        expect(withoutItemMethod(await getPlan(ym)), `${ym} as of today ${now}`).toEqual(legacy);
      }
    }
  });

  it('getLoans gives the same views for every window around the schedule', async () => {
    await fixtures();
    for (let ym = '2026-01'; ym <= '2027-09'; ym = shiftYm(ym, 1)) {
      expect(withoutPrincipal(await getLoans(ym)), ym).toEqual(await legacyGetLoans(ym));
      expect(withoutPrincipal(await getLoans(ym, 2)), `${ym} w2`).toEqual(
        await legacyGetLoans(ym, 2),
      );
    }
  });

  it('really exercises overrides, accruals and the schedule (the fixture is not empty)', async () => {
    await fixtures();
    const groups = await getPlan('2026-09', { nowYm: '2026-09' });
    const items = groups.flatMap((g) => g.items);
    expect(items.some((i) => i.overridden && i.skipped)).toBe(true);
    expect(items.some((i) => i.overridden && !i.skipped)).toBe(true);
    expect(items.filter((i) => i.accrued > 0).length).toBeGreaterThanOrEqual(2);
    expect(items.some((i) => i.loanSuggestion !== null)).toBe(true);
    const loans = await getLoans('2026-09');
    expect(loans.some((l) => !l.flat && l.rows.length > 0 && l.balance !== null)).toBe(true);
  });
});

describeDb('regularAmount', () => {
  it('is the plan_amount value while amount is the override, also when the month is skipped', async () => {
    const id = await itemIdOf('주택청약', null);
    await q(`INSERT INTO plan_amount (item_id, from_ym, amount) VALUES (?, '2026-09', 30000)`, [
      id,
    ]);
    await q(
      `INSERT INTO plan_override (item_id, ym, amount, skipped) VALUES (?, '2026-09', 55000, 0), (?, '2026-10', NULL, 1)`,
      [id, id],
    );
    const pick = async (ym: string) =>
      (await getPlan(ym, { nowYm: ym })).flatMap((g) => g.items).find((i) => i.id === id)!;
    expect(await pick('2026-09')).toMatchObject({
      amount: 55_000,
      regularAmount: 30_000,
      overridden: true,
    });
    expect(await pick('2026-10')).toMatchObject({
      amount: 0,
      regularAmount: 30_000,
      skipped: true,
    });
    expect(await pick('2026-08')).toMatchObject({
      amount: 20_000,
      regularAmount: 20_000,
      overridden: false,
    });
  });
});

describeDb('small read helpers that replaced page SQL', () => {
  it('getGroupMethods lists active groups with their method id, without the whole plan', async () => {
    await q(`UPDATE plan_group SET archived_at = NOW() WHERE name = '경조사비'`);
    const rows = await getGroupMethods();
    expect(rows.map((r) => r.name)).not.toContain('경조사비');
    expect(rows.find((r) => r.name === '생활비 유동')?.method_id).toBe(
      await idOf('method', '수협'),
    );
    expect(rows.find((r) => r.name === '월급')?.method_id).toBeNull();
  });

  it('getLoanOptions lists the loans of the book in sort order', async () => {
    const rows = await getLoanOptions();
    expect(rows.map((r) => r.name)).toEqual(
      (
        await q<{ name: string }>(`SELECT name FROM loan WHERE book_id = 1 ORDER BY sort_order, id`)
      ).map((r) => r.name),
    );
    expect(rows).toHaveLength(3);
  });
});
