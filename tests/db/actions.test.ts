import { beforeEach, expect, it, vi } from 'vitest';
import { getPlan } from '@/lib/plan';
import { SCHEDULE, pathsOf } from '@/lib/areas';
import { unwrap } from '@/lib/result';
import { CAL_COLORS } from '@/lib/calendar';
import { describeDb, idOf, insert, itemIdOf, one, q } from './helpers';

/**
 * 서버 액션을 진짜 DB에 대고 부른다. 세션(`@/auth`)과 재검증(`next/cache`)만 흉내 낸다.
 * 결과는 액션이 아니라 DB를 직접 읽어서 본다 - 구현의 출력을 기대값으로 쓰지 않는다.
 */

const m = vi.hoisted(() => ({
  currentUser: vi.fn(async (): Promise<string | null> => '111'),
  revalidatePath: vi.fn(),
  findCalendars: vi.fn(async (): Promise<string[]> => ['https://cal/1/']),
}));

vi.mock('@/auth', () => ({ currentUser: m.currentUser }));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath }));
vi.mock('@/lib/caldav', () => ({ findCalendars: m.findCalendars }));

const A = await import('@/lib/actions');

beforeEach(() => {
  m.currentUser.mockImplementation(async () => '111');
  m.findCalendars.mockImplementation(async () => ['https://cal/1/']);
  m.revalidatePath.mockClear();
  m.findCalendars.mockClear();
});

const revalidated = () => m.revalidatePath.mock.calls.map((c) => c[0]);

async function count(sql: string, params: unknown[] = []) {
  return Number((await one<{ n: number }>(sql, params)).n);
}

async function entryInput(over: Partial<Parameters<typeof A.addEntry>[0]> = {}) {
  return {
    amount: 8_500,
    categoryId: await idOf('category', '식비'),
    methodId: await idOf('method', '수협'),
    occurredOn: '2026-09-06',
    memo: '점심',
    ...over,
  };
}

describeDb('session check', () => {
  it('refuses every action without an allowed user and writes nothing', async () => {
    m.currentUser.mockImplementation(async () => null);
    await expect(A.addEntry(await entryInput())).rejects.toThrow('로그인이 필요합니다');
    await expect(A.saveMethod({ id: null, name: '새카드' })).rejects.toThrow('로그인이 필요합니다');
    expect(await count('SELECT COUNT(*) AS n FROM entry')).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM method WHERE name = '새카드'`)).toBe(0);
  });
});

describeDb('living cost entries', () => {
  it('adds an entry with who wrote it', async () => {
    unwrap(await A.addEntry(await entryInput()));
    const e = await one(`SELECT amount, occurred_on, memo, created_by, method_id FROM entry`);
    expect(e).toMatchObject({
      amount: 8_500,
      occurred_on: '2026-09-06',
      memo: '점심',
      created_by: '111',
    });
    expect(Number(e.method_id)).toBe(await idOf('method', '수협'));
  });

  it('stores an empty memo as NULL', async () => {
    unwrap(await A.addEntry(await entryInput({ memo: '' })));
    expect((await one(`SELECT memo FROM entry`)).memo).toBeNull();
  });

  it.each([0, -100])('refuses amount %i', async (amount) => {
    expect(await A.addEntry(await entryInput({ amount }))).toMatchObject({
      ok: false,
      error: expect.stringContaining('금액을 넣어주세요'),
    });
    expect(await count('SELECT COUNT(*) AS n FROM entry')).toBe(0);
  });

  it('revalidates every wallet screen, the wallet settings and the hub', async () => {
    unwrap(await A.addEntry(await entryInput()));
    expect(revalidated().sort()).toEqual(
      ['/', '/wallet', '/wallet/log', '/wallet/plan', '/wallet/loans', '/wallet/settings'].sort(),
    );
  });

  it('updates an entry', async () => {
    unwrap(await A.addEntry(await entryInput()));
    const { id } = await one<{ id: number }>('SELECT id FROM entry');
    await A.updateEntry({
      ...(await entryInput({ amount: 9_900, memo: null, methodId: null })),
      id: Number(id),
      occurredOn: '2026-09-07',
    });
    expect(await one('SELECT amount, occurred_on, memo, method_id FROM entry')).toMatchObject({
      amount: 9_900,
      occurred_on: '2026-09-07',
      memo: null,
      method_id: null,
    });
  });

  it('refuses to update with a non-positive amount', async () => {
    expect(await A.updateEntry({ ...(await entryInput({ amount: 0 })), id: 1 })).toMatchObject({
      ok: false,
      error: expect.stringContaining('금액'),
    });
  });

  it('does not update a deleted entry', async () => {
    unwrap(await A.addEntry(await entryInput()));
    const id = Number((await one<{ id: number }>('SELECT id FROM entry')).id);
    await A.deleteEntry(id);
    await A.updateEntry({ ...(await entryInput({ amount: 1 })), id });
    expect((await one('SELECT amount FROM entry')).amount).toBe(8_500);
  });

  it('soft-deletes and restores an entry', async () => {
    unwrap(await A.addEntry(await entryInput()));
    const id = Number((await one<{ id: number }>('SELECT id FROM entry')).id);
    await A.deleteEntry(id);
    expect((await one('SELECT deleted_at FROM entry')).deleted_at).not.toBeNull();
    await A.restoreEntry(id);
    expect((await one('SELECT deleted_at FROM entry')).deleted_at).toBeNull();
  });
});

// 금액은 저장 방식(plan_item.amount / plan_amount / 016 이후 '0000-01' 행)이 바뀌어도
// 살아남도록 화면이 읽는 getPlan으로 확인한다. 기대값은 002 시드에서 손으로 가져왔다
async function planItem(itemId: number, ym: string) {
  const groups = await getPlan(ym);
  return groups.flatMap((g) => g.items).find((i) => i.id === itemId);
}

async function amountIn(itemId: number, ym: string) {
  return (await planItem(itemId, ym))?.amount;
}

describeDb('setItemAmount (from this month on)', () => {
  it('applies the amount from that month on, leaving earlier months alone', async () => {
    const id = await itemIdOf('생활비 고정', '핸드폰');
    await A.setItemAmount(id, '2026-09', 60_000);
    expect(await amountIn(id, '2026-08')).toBe(56_000);
    expect(await amountIn(id, '2026-09')).toBe(60_000);
    expect(await amountIn(id, '2027-03')).toBe(60_000);
  });

  it('overwrites a second edit in the same month', async () => {
    const id = await itemIdOf('생활비 고정', '핸드폰');
    await A.setItemAmount(id, '2026-09', 60_000);
    await A.setItemAmount(id, '2026-09', 61_000);
    expect(await amountIn(id, '2026-09')).toBe(61_000);
  });

  it('keeps a later change in force after it', async () => {
    const id = await itemIdOf('생활비 고정', '핸드폰');
    await A.setItemAmount(id, '2026-11', 70_000);
    await A.setItemAmount(id, '2026-09', 60_000);
    expect(await amountIn(id, '2026-10')).toBe(60_000);
    expect(await amountIn(id, '2026-11')).toBe(70_000);
  });

  it('removes a this-month-only override for that month because the edit is newer', async () => {
    const id = await itemIdOf('생활비 고정', '핸드폰');
    await q(
      `INSERT INTO plan_override (item_id, ym, amount) VALUES (?, '2026-09', 1), (?, '2026-10', 2)`,
      [id, id],
    );
    await A.setItemAmount(id, '2026-09', 60_000);
    expect(await planItem(id, '2026-09')).toMatchObject({ amount: 60_000, overridden: false });
    expect(await planItem(id, '2026-10')).toMatchObject({ amount: 2, overridden: true });
  });

  it('rounds to whole won', async () => {
    const id = await itemIdOf('생활비 고정', '핸드폰');
    await A.setItemAmount(id, '2026-09', 1234.6);
    expect(await amountIn(id, '2026-09')).toBe(1235);
  });

  it('refuses a negative amount and changes nothing', async () => {
    const id = await itemIdOf('생활비 고정', '핸드폰');
    expect(await A.setItemAmount(id, '2026-10', -5)).toMatchObject({ ok: false });
    expect(await amountIn(id, '2026-10')).toBe(56_000);
  });

  it('refuses a malformed month', async () => {
    expect(await A.setItemAmount(1, '2026-9', 1)).toMatchObject({
      ok: false,
      error: expect.stringContaining('잘못된 월'),
    });
  });
});

describeDb('saveItem', () => {
  const base = {
    id: null as number | null,
    name: '보험',
    amount: 33_000,
    payDay: 15,
    startYm: null as string | null,
    endYm: null as string | null,
    memo: null as string | null,
    accrues: false,
    loanId: null as number | null,
    onlyThisMonth: false,
    ym: '2026-09',
  };

  it('creates a new item at the end of its group with its amount in force from this month', async () => {
    const groupId = await idOf('plan_group', '생활비 고정');
    const id = unwrap(await A.saveItem({ ...base, groupId }));
    const row = await one('SELECT name, pay_day, sort_order FROM plan_item WHERE id = ?', [id]);
    // 생활비 고정의 마지막 sort_order는 쿠팡의 80
    expect(row).toEqual({ name: '보험', pay_day: 15, sort_order: 90 });
    expect(await planItem(id, '2026-09')).toMatchObject({
      name: '보험',
      amount: 33_000,
      payDay: 15,
    });
    expect(await amountIn(id, '2027-01')).toBe(33_000);
  });

  it('applies a new item amount from its earlier start month', async () => {
    const groupId = await idOf('plan_group', '생활비 고정');
    const id = unwrap(await A.saveItem({ ...base, groupId, startYm: '2026-06' }));
    expect(await amountIn(id, '2026-06')).toBe(33_000);
    expect(await planItem(id, '2026-05')).toBeUndefined();
  });

  it('shows a new item that starts later only from its start month', async () => {
    const groupId = await idOf('plan_group', '생활비 고정');
    const id = unwrap(await A.saveItem({ ...base, groupId, startYm: '2026-12' }));
    expect(await planItem(id, '2026-11')).toBeUndefined();
    expect(await amountIn(id, '2026-12')).toBe(33_000);
  });

  it('changes this month only with onlyThisMonth, leaving other months alone', async () => {
    const id = await itemIdOf('생활비 고정', '핸드폰');
    const groupId = await idOf('plan_group', '생활비 고정');
    unwrap(
      await A.saveItem({
        ...base,
        id,
        groupId,
        name: '핸드폰',
        amount: 10_000,
        payDay: 11,
        onlyThisMonth: true,
      }),
    );
    expect(await planItem(id, '2026-09')).toMatchObject({
      amount: 10_000,
      overridden: true,
      skipped: false,
    });
    expect(await planItem(id, '2026-08')).toMatchObject({ amount: 56_000, overridden: false });
    expect(await planItem(id, '2026-10')).toMatchObject({ amount: 56_000, overridden: false });
  });

  it('turns a skipped month back into an amount with onlyThisMonth', async () => {
    const id = await itemIdOf('생활비 고정', '핸드폰');
    const groupId = await idOf('plan_group', '생활비 고정');
    await q(`INSERT INTO plan_override (item_id, ym, skipped) VALUES (?, '2026-09', 1)`, [id]);
    unwrap(await A.saveItem({ ...base, id, groupId, amount: 10_000, onlyThisMonth: true }));
    expect(await planItem(id, '2026-09')).toMatchObject({ amount: 10_000, skipped: false });
  });

  it('applies the amount from this month on otherwise, drops this month override and saves the details', async () => {
    const id = await itemIdOf('생활비 고정', '핸드폰');
    const groupId = await idOf('plan_group', '생활비 고정');
    await q(`INSERT INTO plan_override (item_id, ym, amount) VALUES (?, '2026-09', 1)`, [id]);
    unwrap(
      await A.saveItem({
        ...base,
        id,
        groupId,
        name: '휴대폰',
        amount: 60_000,
        payDay: 12,
        memo: '알뜰폰',
      }),
    );
    expect(await planItem(id, '2026-09')).toMatchObject({
      name: '휴대폰',
      amount: 60_000,
      overridden: false,
      payDay: 12,
      memo: '알뜰폰',
    });
    expect(await amountIn(id, '2026-08')).toBe(56_000);
    expect(await amountIn(id, '2026-12')).toBe(60_000);
  });

  it('refuses a malformed month', async () => {
    expect(await A.saveItem({ ...base, groupId: 1, ym: 'x' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('잘못된 월'),
    });
  });
});

describeDb('archive, skip and clear', () => {
  it('archives an item instead of deleting it', async () => {
    const id = await itemIdOf('생활비 고정', '쿠팡');
    await A.archiveItem(id);
    expect(
      (await one('SELECT archived_at FROM plan_item WHERE id = ?', [id])).archived_at,
    ).not.toBeNull();
  });

  it('skips an item for one month, also over an existing override', async () => {
    const id = await itemIdOf('생활비 고정', '쿠팡');
    await q(`INSERT INTO plan_override (item_id, ym, amount) VALUES (?, '2026-09', 5)`, [id]);
    await A.skipItemThisMonth(id, '2026-09');
    expect(await one('SELECT skipped FROM plan_override WHERE item_id = ?', [id])).toEqual({
      skipped: 1,
    });
  });

  it('skips an item that had no override', async () => {
    const id = await itemIdOf('생활비 고정', '쿠팡');
    await A.skipItemThisMonth(id, '2026-10');
    expect(await one('SELECT ym, skipped FROM plan_override WHERE item_id = ?', [id])).toEqual({
      ym: '2026-10',
      skipped: 1,
    });
  });

  it('refuses to skip a malformed month', async () => {
    expect(await A.skipItemThisMonth(1, '2026-13')).toMatchObject({
      ok: false,
      error: expect.stringContaining('잘못된 월'),
    });
  });

  it('clears only that month override', async () => {
    const id = await itemIdOf('생활비 고정', '쿠팡');
    await q(
      `INSERT INTO plan_override (item_id, ym, skipped) VALUES (?, '2026-09', 1), (?, '2026-10', 1)`,
      [id, id],
    );
    await A.clearOverride(id, '2026-09');
    expect(await q('SELECT ym FROM plan_override WHERE item_id = ?', [id])).toEqual([
      { ym: '2026-10' },
    ]);
  });
});

describeDb('saveGroup', () => {
  const variableGroups = () =>
    q<{ name: string }>('SELECT name FROM plan_group WHERE is_variable = 1');

  it('keeps a single variable budget group when a new variable group is created', async () => {
    await A.saveGroup({
      id: null,
      name: '새 유동',
      methodId: null,
      isVariable: true,
      kind: 'expense',
    });
    expect(await variableGroups()).toEqual([{ name: '새 유동' }]);
  });

  it('keeps a single variable budget group when an existing group becomes variable', async () => {
    const id = await idOf('plan_group', '용돈');
    await A.saveGroup({ id, name: '용돈', methodId: null, isVariable: true, kind: 'expense' });
    expect(await variableGroups()).toEqual([{ name: '용돈' }]);
  });

  it('starts a new group with one unnamed zero item at the end of the list', async () => {
    await A.saveGroup({
      id: null,
      name: '  반려동물  ',
      methodId: await idOf('method', '현금'),
      isVariable: false,
      kind: 'expense',
    });
    const g = await one(
      'SELECT id, name, sort_order, rail, is_variable FROM plan_group WHERE name = ?',
      ['반려동물'],
    );
    // 마지막 그룹(생활비 유동)이 90
    expect(g).toMatchObject({ name: '반려동물', sort_order: 100, rail: 'save', is_variable: 0 });
    const plan = await getPlan('2026-09');
    expect(plan.find((x) => x.id === Number(g.id))?.items.map((i) => [i.name, i.amount])).toEqual([
      [null, 0],
    ]);
    expect(await variableGroups()).toEqual([{ name: '생활비 유동' }]);
  });

  it('cuts the name to twelve characters', async () => {
    await A.saveGroup({
      id: null,
      name: '가나다라마바사아자차카타파하',
      methodId: null,
      isVariable: false,
      kind: 'income',
    });
    expect(
      await count(
        `SELECT COUNT(*) AS n FROM plan_group WHERE name = '가나다라마바사아자차카타' AND kind = 'income'`,
      ),
    ).toBe(1);
  });

  it('refuses a blank name', async () => {
    expect(
      await A.saveGroup({ id: null, name: '   ', methodId: null, isVariable: false, kind: 'expense' }),
    ).toMatchObject({ ok: false, error: expect.stringContaining('이름') });
  });

  it('renames a group and changes its method', async () => {
    const id = await idOf('plan_group', '여행적금');
    const method = await idOf('method', '기업');
    await A.saveGroup({ id, name: '여행', methodId: method, isVariable: false, kind: 'expense' });
    const g = await one('SELECT name, method_id FROM plan_group WHERE id = ?', [id]);
    expect(g.name).toBe('여행');
    expect(Number(g.method_id)).toBe(method);
  });

  it('archives a group', async () => {
    const id = await idOf('plan_group', '여행적금');
    await A.archiveGroup(id);
    expect(
      (await one('SELECT archived_at FROM plan_group WHERE id = ?', [id])).archived_at,
    ).not.toBeNull();
  });
});

describeDb('payment methods', () => {
  it('adds a method at the end', async () => {
    await A.saveMethod({ id: null, name: ' 토스 ' });
    // 마지막은 삼성카드 70
    expect(await one(`SELECT sort_order FROM method WHERE name = '토스'`)).toEqual({
      sort_order: 80,
    });
  });

  it('renames a method', async () => {
    const id = await idOf('method', '국민');
    await A.saveMethod({ id, name: 'KB' });
    expect((await one('SELECT name FROM method WHERE id = ?', [id])).name).toBe('KB');
  });

  it('refuses a blank name', async () => {
    expect(await A.saveMethod({ id: null, name: ' ' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('이름'),
    });
  });

  it('refuses to delete a method a group uses', async () => {
    const id = await idOf('method', '수협');
    expect(await A.deleteMethod(id)).toMatchObject({
      ok: false,
      error: expect.stringContaining('지울 수 없습니다'),
    });
    expect(await count('SELECT COUNT(*) AS n FROM method WHERE id = ?', [id])).toBe(1);
  });

  it('deletes an unused method', async () => {
    const id = await idOf('method', '삼성카드');
    await A.deleteMethod(id);
    expect(await count('SELECT COUNT(*) AS n FROM method WHERE id = ?', [id])).toBe(0);
  });

  it('keeps a method that only entries use', async () => {
    const id = await idOf('method', '삼성카드');
    await insert(
      `INSERT INTO entry (category_id, method_id, amount, occurred_on) VALUES (?, ?, 1000, '2026-09-01')`,
      [await idOf('category', '식비'), id],
    );
    expect(await A.deleteMethod(id)).toMatchObject({ ok: false });
    expect(await count('SELECT COUNT(*) AS n FROM method WHERE id = ?', [id])).toBe(1);
  });

  it('explains in Korean why a method used only by entries cannot be deleted', async () => {
    const id = await idOf('method', '삼성카드');
    await insert(
      `INSERT INTO entry (category_id, method_id, amount, occurred_on) VALUES (?, ?, 1000, '2026-09-01')`,
      [await idOf('category', '식비'), id],
    );
    expect(await A.deleteMethod(id)).toMatchObject({
      ok: false,
      error: expect.stringContaining('지울 수 없습니다'),
    });
  });

  it('swaps sort order with the next method when moved down', async () => {
    const a = await idOf('method', '현금');
    const b = await idOf('method', '국민');
    await A.moveMethod(a, 1);
    expect(
      await q('SELECT name, sort_order FROM method WHERE id IN (?, ?) ORDER BY sort_order', [a, b]),
    ).toEqual([
      { name: '국민', sort_order: 20 },
      { name: '현금', sort_order: 30 },
    ]);
  });

  it('swaps with the previous method when moved up', async () => {
    const a = await idOf('method', '국민');
    await A.moveMethod(a, -1);
    expect((await one('SELECT sort_order FROM method WHERE id = ?', [a])).sort_order).toBe(20);
  });

  it('does nothing when moving the first method up or an unknown id', async () => {
    const first = await idOf('method', '신한 신용');
    await A.moveMethod(first, -1);
    await A.moveMethod(999_999, 1);
    expect(await q('SELECT name FROM method ORDER BY sort_order, id')).toEqual(
      ['신한 신용', '현금', '국민', '기업', '수협', '신한은행', '삼성카드'].map((name) => ({
        name,
      })),
    );
  });
});

describeDb('saveFlatLoan', () => {
  it('updates the balance and interest of a loan without a schedule', async () => {
    const id = await idOf('loan', '신용대출');
    await A.saveFlatLoan({ id, balance: 25_000_000, monthly: 100_000 });
    expect(await one('SELECT balance, monthly FROM loan WHERE id = ?', [id])).toEqual({
      balance: 25_000_000,
      monthly: 100_000,
    });
  });

  it('refuses to change a loan that has a bank schedule', async () => {
    const id = await idOf('loan', '아낌e보금자리론');
    await q(
      `INSERT INTO loan_schedule (loan_id, seq, ym, due_date, total, principal, interest, balance)
       VALUES (?, 1, '2026-09', '2026-09-08', 370000, 1, 1, 100000000)`,
      [id],
    );
    await A.saveFlatLoan({ id, balance: 1, monthly: 1 });
    expect(await one('SELECT balance, monthly FROM loan WHERE id = ?', [id])).toEqual({
      balance: null,
      monthly: null,
    });
  });

  it.each([
    [{ balance: -1, monthly: 0 }, '원금'],
    [{ balance: 1.5, monthly: 0 }, '원금'],
    [{ balance: 0, monthly: -1 }, '이자'],
    [{ balance: 0, monthly: 0.5 }, '이자'],
  ])('refuses %o', async (vals, msg) => {
    expect(await A.saveFlatLoan({ id: 1, ...vals })).toMatchObject({
      ok: false,
      error: expect.stringContaining(msg),
    });
  });
});

describeDb('categories', () => {
  it('adds a category before 기타, after the last normal one', async () => {
    await A.saveCategory({ id: null, name: '병원', hidden: false });
    // 정상 카테고리의 마지막은 생활·미용 60. 기타(999)는 세지 않는다
    expect(await one(`SELECT sort_order, is_fallback FROM category WHERE name = '병원'`)).toEqual({
      sort_order: 70,
      is_fallback: 0,
    });
  });

  it('hides and unhides a normal category', async () => {
    const id = await idOf('category', '교통');
    await A.saveCategory({ id, name: '교통', hidden: true });
    expect(
      (await one('SELECT hidden_at FROM category WHERE id = ?', [id])).hidden_at,
    ).not.toBeNull();
    await A.saveCategory({ id, name: '교통', hidden: false });
    expect((await one('SELECT hidden_at FROM category WHERE id = ?', [id])).hidden_at).toBeNull();
  });

  it('never hides the fallback category 기타 but still renames it', async () => {
    const id = await idOf('category', '기타');
    await A.saveCategory({ id, name: '그외', hidden: true });
    expect(await one('SELECT name, hidden_at FROM category WHERE id = ?', [id])).toEqual({
      name: '그외',
      hidden_at: null,
    });
  });

  it('refuses a blank name', async () => {
    expect(await A.saveCategory({ id: null, name: '', hidden: false })).toMatchObject({
      ok: false,
      error: expect.stringContaining('이름'),
    });
  });

  it('swaps a category with its neighbour', async () => {
    const food = await idOf('category', '식비');
    await A.moveCategory(food, 1);
    expect(await q(`SELECT name FROM category ORDER BY sort_order LIMIT 2`)).toEqual([
      { name: '카페·간식' },
      { name: '식비' },
    ]);
  });

  it('never moves 기타 and never moves past it', async () => {
    const etc = await idOf('category', '기타');
    const last = await idOf('category', '생활·미용');
    await A.moveCategory(etc, -1);
    await A.moveCategory(last, 1);
    expect((await one('SELECT sort_order FROM category WHERE id = ?', [etc])).sort_order).toBe(999);
    expect((await one('SELECT sort_order FROM category WHERE id = ?', [last])).sort_order).toBe(60);
  });

  it('does nothing for an unknown category', async () => {
    await A.moveCategory(999_999, 1);
    expect(await q('SELECT name FROM category ORDER BY sort_order')).toEqual(
      ['식비', '카페·간식', '장보기', '교통', '문화·여가', '생활·미용', '기타'].map((name) => ({
        name,
      })),
    );
  });
});

describeDb('calendar connections', () => {
  async function source(
    over: { owner?: string; provider?: string; account?: string; credential?: string | null } = {},
  ) {
    return insert(
      `INSERT INTO calendar_source (owner, provider, account, credential, color, sort_order, synced_at, synced_year)
       VALUES (?, ?, ?, ?, '#5b8def', 0, UTC_TIMESTAMP(), '2026')`,
      [
        over.owner ?? '가람',
        over.provider ?? 'google',
        over.account ?? 'a@example.com',
        over.credential ?? 'refresh',
      ],
    );
  }

  it('disconnect removes the credential and the imported events and archives the source', async () => {
    const id = await source();
    const other = await source({ owner: '아내', provider: 'naver', account: 'wife' });
    await q(
      `INSERT INTO calendar_event (source_id, uid, title, starts_on, ends_on) VALUES (?, 'x', 't', '2026-09-01', '2026-09-01'), (?, 'y', 't', '2026-09-01', '2026-09-01')`,
      [id, other],
    );
    await A.disconnectCalendar(id);
    expect(
      await one(
        'SELECT credential, account, synced_at, archived_at FROM calendar_source WHERE id = ?',
        [id],
      ),
    ).toMatchObject({
      credential: null,
      account: null,
      synced_at: null,
    });
    expect(
      (await one('SELECT archived_at FROM calendar_source WHERE id = ?', [id])).archived_at,
    ).not.toBeNull();
    expect(await q('SELECT source_id FROM calendar_event')).toEqual([{ source_id: other }]);
    expect(revalidated()).toEqual(
      expect.arrayContaining([...pathsOf(SCHEDULE), '/schedule/settings']),
    );
  });

  it('renames a source, trimmed and cut to twelve characters', async () => {
    const id = await source();
    await A.renameCalendar(id, '  가나다라마바사아자차카타파  ');
    expect((await one('SELECT owner FROM calendar_source WHERE id = ?', [id])).owner).toBe(
      '가나다라마바사아자차카타',
    );
  });

  it('ignores a blank new name', async () => {
    const id = await source();
    await A.renameCalendar(id, '   ');
    expect((await one('SELECT owner FROM calendar_source WHERE id = ?', [id])).owner).toBe('가람');
  });

  it('connects Naver only after the credentials work, with the next color', async () => {
    await source();
    await A.connectNaver(' wife ', ' app-pass ', ' 아내 ');
    expect(m.findCalendars).toHaveBeenCalledWith({ id: 'wife', password: 'app-pass' });
    const row = await one(
      `SELECT owner, account, credential, color, sort_order FROM calendar_source WHERE provider = 'naver'`,
    );
    expect(row).toMatchObject({ owner: '아내', account: 'wife', color: CAL_COLORS[1], sort_order: 10 });
    expect(JSON.parse(row.credential)).toEqual({ id: 'wife', password: 'app-pass' });
  });

  it('uses the account as name when no name is given', async () => {
    await A.connectNaver('wife', 'pw', '');
    expect((await one(`SELECT owner FROM calendar_source WHERE provider = 'naver'`)).owner).toBe(
      'wife',
    );
  });

  it('saves nothing when the credentials are rejected', async () => {
    m.findCalendars.mockImplementation(async () => {
      throw new Error('아이디나 앱 비밀번호가 맞지 않습니다');
    });
    expect(await A.connectNaver('wife', 'bad', '아내')).toMatchObject({
      ok: false,
      error: expect.stringContaining('맞지 않습니다'),
    });
    expect(await count(`SELECT COUNT(*) AS n FROM calendar_source`)).toBe(0);
  });

  it('refuses an empty id or password without calling Naver', async () => {
    expect(await A.connectNaver('', 'pw', 'x')).toMatchObject({
      ok: false,
      error: expect.stringContaining('아이디와 앱 비밀번호'),
    });
    expect(await A.connectNaver('wife', '  ', 'x')).toMatchObject({
      ok: false,
      error: expect.stringContaining('아이디와 앱 비밀번호'),
    });
    expect(m.findCalendars).not.toHaveBeenCalled();
  });

  it('reconnects the same Naver account in place, keeping its name and color', async () => {
    const id = await source({
      owner: '여보',
      provider: 'naver',
      account: 'wife',
      credential: null,
    });
    await q('UPDATE calendar_source SET archived_at = NOW(), sync_error = ? WHERE id = ?', [
      'old',
      id,
    ]);
    await A.connectNaver('wife', 'new-pass', '다른이름');
    expect(await count('SELECT COUNT(*) AS n FROM calendar_source')).toBe(1);
    const row = await one(
      'SELECT owner, credential, archived_at, sync_error, synced_at FROM calendar_source WHERE id = ?',
      [id],
    );
    expect(row).toMatchObject({
      owner: '여보',
      archived_at: null,
      sync_error: null,
      synced_at: null,
    });
    expect(JSON.parse(row.credential).password).toBe('new-pass');
  });
});
