import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import {
  categoryStatsFrom,
  categoryStatsOf,
  getEntries,
  getEntryContext,
  memoSuggestionsByCategory,
  searchEntries,
  spentUntil,
} from '@/lib/entries';
import { getLoanSchedule, getLoans, loansTotalOf } from '@/lib/loans';
import { getCategories } from '@/lib/categories';
import { getSources, needsSync } from '@/lib/calendar';
import { arrangeAreas, getAreaPrefs, getVisibleAreas } from '@/lib/area-prefs';
import { AREAS } from '@/lib/areas';
import { getHubCard, scheduleSummary, walletSummary, SUMMARIES } from '@/lib/hub';
import { getUpcoming } from '@/lib/plan';
import { unwrap } from '@/lib/result';
import { describeDb, idOf, itemIdOf, one, q } from './helpers';

/**
 * 개편이 더한 조회와 액션. 기대값은 DB를 직접 읽거나 손으로 센 값이다.
 */

const m = vi.hoisted(() => ({
  currentUser: vi.fn(async (): Promise<string | null> => '111'),
  signOut: vi.fn(async (opts?: unknown) => void opts),
  revalidatePath: vi.fn(),
}));

vi.mock('@/auth', () => ({ currentUser: m.currentUser, signOut: m.signOut }));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath }));

const A = await import('@/lib/actions');

beforeEach(() => {
  m.currentUser.mockImplementation(async () => '111');
  m.revalidatePath.mockClear();
  m.signOut.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

const revalidated = () => m.revalidatePath.mock.calls.map((c) => c[0]);

async function insertId(statement: string, params: unknown[] = []): Promise<number> {
  const r = (await q(statement, params)) as unknown as { insertId: number };
  return Number(r.insertId);
}

async function entry(
  occurred_on: string,
  amount: number,
  memo: string | null,
  category = '식비',
  opts: { deleted?: boolean; method?: string | null } = {},
): Promise<number> {
  const method = opts.method === undefined ? null : opts.method;
  return insertId(
    `INSERT INTO entry (book_id, category_id, method_id, amount, occurred_on, memo, created_by, deleted_at)
     VALUES (1, ?, ?, ?, ?, ?, 't', ${opts.deleted ? 'NOW()' : 'NULL'})`,
    [
      await idOf('category', category),
      method ? await idOf('method', method) : null,
      amount,
      occurred_on,
      memo,
    ],
  );
}

function setToday(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
}

// ── 액션 ────────────────────────────────────────────────────

describeDb('restoreItem / restoreGroup', () => {
  it('brings back an archived item and group within this book only', async () => {
    const item = await itemIdOf('주택청약', null);
    const group = await idOf('plan_group', '주택청약');
    await A.archiveItem(item);
    await A.archiveGroup(group);
    await A.restoreItem(item);
    await A.restoreGroup(group);
    expect(await one(`SELECT archived_at FROM plan_item WHERE id = ?`, [item])).toEqual({
      archived_at: null,
    });
    expect(await one(`SELECT archived_at FROM plan_group WHERE id = ?`, [group])).toEqual({
      archived_at: null,
    });
    expect(revalidated()).toContain('/');

    const foreign = await insertId(
      `INSERT INTO plan_group (book_id, kind, name, sort_order, archived_at) VALUES (2, 'expense', '남', 10, NOW())`,
    );
    await A.restoreGroup(foreign);
    expect(
      (await one<{ a: unknown }>(`SELECT archived_at AS a FROM plan_group WHERE id = ?`, [foreign]))
        .a,
    ).not.toBeNull();
  });

  it('refuses without a user', async () => {
    m.currentUser.mockImplementation(async () => null);
    await expect(A.restoreItem(1)).rejects.toThrow('로그인이 필요합니다');
    await expect(A.restoreGroup(1)).rejects.toThrow('로그인이 필요합니다');
  });
});

describeDb('saveItem drops this month override when saved without onlyThisMonth', () => {
  it('removes the override for that month and records the amount from then on', async () => {
    const id = await itemIdOf('주택청약', null);
    await q(
      `INSERT INTO plan_override (item_id, ym, amount) VALUES (?, '2026-09', 1), (?, '2026-10', 2)`,
      [id, id],
    );
    unwrap(
      await A.saveItem({
        id,
        groupId: await idOf('plan_group', '주택청약'),
        name: null,
        amount: 30_000,
        payDay: 6,
        startYm: null,
        endYm: null,
        memo: null,
        accrues: false,
        loanId: null,
        onlyThisMonth: false,
        ym: '2026-09',
      }),
    );
    expect(await q(`SELECT ym FROM plan_override WHERE item_id = ?`, [id])).toEqual([
      { ym: '2026-10' },
    ]);
    expect(
      await q(`SELECT amount FROM plan_amount WHERE item_id = ? AND from_ym = '2026-09'`, [id]),
    ).toEqual([{ amount: 30_000 }]);
  });
});

describeDb('addEntry returns the new id', () => {
  it('gives back the id so the 5-second undo can delete that row', async () => {
    const res = unwrap(
      await A.addEntry({
        amount: 4_500,
        categoryId: await idOf('category', '카페·간식'),
        methodId: null,
        occurredOn: '2026-11-28',
      }),
    );
    expect(await one(`SELECT amount FROM entry WHERE id = ?`, [res.id])).toEqual({ amount: 4_500 });
    await A.deleteEntry(res.id);
    expect(
      (await one<{ d: unknown }>(`SELECT deleted_at AS d FROM entry WHERE id = ?`, [res.id])).d,
    ).not.toBeNull();
  });
});

describeDb('every write revalidates the hub', () => {
  it('wallet, calendar and area writes all include "/"', async () => {
    await A.saveMethod({ id: null, name: '새카드' });
    expect(revalidated()).toEqual(expect.arrayContaining(['/', '/wallet', '/wallet/settings']));
    m.revalidatePath.mockClear();
    const s = await insertId(
      `INSERT INTO calendar_source (book_id, owner, provider, account, credential, color, sort_order)
       VALUES (1, '나', 'google', 'a@b', 'tok', '#5b8def', 0)`,
    );
    await A.renameCalendar(s, '가람');
    expect(revalidated()).toEqual(expect.arrayContaining(['/', '/schedule', '/schedule/settings']));
  });
});

describeDb('saveAreaPref / getAreaPrefs', () => {
  // 영역 표는 늘어난다. 기대값은 표에서 만든다 - 표에 한 줄이 붙어도 이 테스트를 고치지 않게
  const ALL = AREAS.map((a) => a.slug);
  const rest = (...first: string[]) => [...first, ...ALL.filter((s) => !first.includes(s))];

  it('stores the order and hidden flags, appending areas left out of the order', async () => {
    unwrap(await A.saveAreaPref(['schedule'], ['schedule']));
    expect(await getAreaPrefs()).toEqual(
      rest('schedule').map((slug, i) => ({
        slug,
        sort_order: (i + 1) * 10,
        hidden: slug === 'schedule' ? 1 : 0,
      })),
    );
    expect((await getVisibleAreas()).map((a) => a.slug)).toEqual(
      rest('schedule').filter((s) => s !== 'schedule'),
    );
    // 다시 저장하면 통째로 갈아끼운다
    unwrap(await A.saveAreaPref([...ALL].reverse(), []));
    expect((await getVisibleAreas()).map((a) => a.slug)).toEqual([...ALL].reverse());
  });

  it('refuses unknown slugs, duplicates and hiding every area, and writes nothing', async () => {
    expect(await A.saveAreaPref(['nope'], [])).toMatchObject({
      ok: false,
      error: '잘못된 영역입니다',
    });
    expect(await A.saveAreaPref(['wallet', 'wallet'], [])).toMatchObject({
      ok: false,
      error: '잘못된 영역입니다',
    });
    expect(await A.saveAreaPref([], ALL)).toMatchObject({
      ok: false,
      error: '영역을 하나는 남겨주세요',
    });
    expect(await A.saveAreaPref('wallet' as never, [])).toMatchObject({
      ok: false,
      error: '잘못된 영역입니다',
    });
    expect(await getAreaPrefs()).toEqual([]);
  });

  it('with no rows keeps the registry order, all visible', async () => {
    expect((await getVisibleAreas()).map((a) => a.slug)).toEqual(ALL);
  });

  it('arrangeAreas ignores rows for areas that left the registry', () => {
    const out = arrangeAreas([
      { slug: 'gone', sort_order: 5, hidden: 0 },
      { slug: 'schedule', sort_order: 10, hidden: 0 },
    ]);
    expect(out.map((x) => x.area.slug)).toEqual(rest('schedule'));
  });
});

describeDb('signOut', () => {
  it('signs out to the login page', async () => {
    await A.signOut();
    expect(m.signOut).toHaveBeenCalledWith({ redirectTo: '/login' });
  });
});

// ── 대출 ────────────────────────────────────────────────────

describeDb('loans: original principal, window, total, full schedule', () => {
  async function schedule() {
    const id = await idOf('loan', '아낌e보금자리론');
    for (let i = 0; i < 24; i++) {
      const y = 2026 + Math.floor((8 + i) / 12);
      const ym = `${y}-${String(((8 + i) % 12) + 1).padStart(2, '0')}`;
      await q(
        `INSERT INTO loan_schedule (loan_id, seq, ym, due_date, total, principal, interest, balance)
         VALUES (?, ?, ?, ?, 370000, ?, 250000, ?)`,
        [id, i + 1, ym, `${ym}-08`, 120_000 + i, 100_000_000 - (i + 1) * 120_000],
      );
    }
    return id;
  }

  it('takes the first row balance + principal as the original principal, and balance for flat loans', async () => {
    await schedule();
    const loans = await getLoans('2026-11');
    const sched = loans.find((l) => l.name === '아낌e보금자리론');
    expect(sched?.originalPrincipal).toBe(100_000_000 - 120_000 + 120_000);
    const flat = loans.find((l) => l.name === '신용대출');
    expect(flat?.flat).toBe(true);
    expect(flat?.originalPrincipal).toBe(flat?.balance);
  });

  it('reads an asymmetric window (two back, nine ahead)', async () => {
    await schedule();
    const sched = (await getLoans('2026-11', { before: 2, after: 9 })).find(
      (l) => l.name === '아낌e보금자리론',
    );
    expect(sched?.rows.map((r) => r.ym)).toEqual([
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
      '2027-03',
      '2027-04',
      '2027-05',
      '2027-06',
      '2027-07',
      '2027-08',
    ]);
  });

  it('sums this month across loans, counting a loan without a value as zero', async () => {
    await schedule();
    const loans = await getLoans('2026-11');
    const expected = loans.reduce((a, l) => a + (l.thisMonth ?? 0), 0);
    expect(loansTotalOf(loans)).toBe(expected);
    expect(expected).toBeGreaterThanOrEqual(370_000);
    expect(loansTotalOf([])).toBe(0);
  });

  it('returns the whole schedule of one loan through the action, and nothing for another book', async () => {
    const id = await schedule();
    expect(unwrap(await A.fetchLoanSchedule(id)).map((r) => r.seq)).toEqual(
      Array.from({ length: 24 }, (_, i) => i + 1),
    );
    const other = await insertId(
      `INSERT INTO loan (book_id, name, sort_order) VALUES (2, '남의대출', 0)`,
    );
    await q(
      `INSERT INTO loan_schedule (loan_id, seq, ym, due_date, total, principal, interest, balance)
       VALUES (?, 1, '2026-09', '2026-09-08', 1, 1, 0, 0)`,
      [other],
    );
    expect(await getLoanSchedule(other)).toEqual([]);
  });
});

// ── 카테고리 색 ─────────────────────────────────────────────

describeDb('category hue after 015/016', () => {
  it('gives every category a hue, distinct among the visible ones, with 기타 on 6', async () => {
    const cats = await getCategories();
    expect(cats.every((c) => Number.isInteger(c.hue))).toBe(true);
    const visible = cats.filter((c) => !c.hidden_at).map((c) => c.hue);
    expect(new Set(visible).size).toBe(visible.length);
    expect(cats.find((c) => c.is_fallback)?.hue).toBe(6);
  });
});

describeDb('category hue repair on write', () => {
  const hueOf = async (name: string) =>
    Number((await one<{ hue: number }>(`SELECT hue FROM category WHERE name = ?`, [name])).hue);

  it('an unhidden category that collides with a visible one moves to a free hue', async () => {
    // 교통(3)을 숨기고, 숨긴 동안 새 카테고리가 3을 가져간다
    const 교통 = await idOf('category', '교통');
    unwrap(await A.saveCategory({ id: 교통, name: '교통', hidden: true }));
    unwrap(await A.saveCategory({ id: null, name: '의료', hidden: false }));
    expect(await hueOf('의료')).toBe(3);
    unwrap(await A.saveCategory({ id: 교통, name: '교통', hidden: false }));
    const visible = (await getCategories()).filter((c) => !c.hidden_at).map((c) => c.hue);
    expect(new Set(visible).size).toBe(visible.length);
    expect(await hueOf('의료')).toBe(3); // 원래 보이던 쪽은 그대로
    expect(await hueOf('교통')).not.toBe(3);
  });

  it('a category inserted by code that does not know hue (default 6) gets a hue on the next write', async () => {
    await q(`INSERT INTO category (book_id, name, sort_order) VALUES (1, '옛판', 70)`);
    expect(await hueOf('옛판')).toBe(6);
    unwrap(
      await A.saveCategory({ id: await idOf('category', '식비'), name: '식비', hidden: false }),
    );
    expect(await hueOf('옛판')).toBe(7);
    expect(await hueOf('기타')).toBe(6);
  });
});

describeDb('expected failures come back as results, not throws', () => {
  it('maps a vanished category (FK 1452) and a duplicate name (1062) to Korean messages', async () => {
    const r1 = await A.addEntry({
      amount: 1_000,
      categoryId: 999_999,
      methodId: null,
      occurredOn: '2026-09-01',
    });
    expect(r1).toEqual({ ok: false, error: expect.stringContaining('새로고침') });
    const r2 = await A.saveMethod({ id: null, name: '수협' });
    expect(r2).toEqual({ ok: false, error: '같은 이름이 이미 있습니다' });
  });

  it('still throws when the session is gone', async () => {
    m.currentUser.mockImplementation(async () => null);
    await expect(
      A.addEntry({ amount: 1, categoryId: 1, methodId: null, occurredOn: '2026-09-01' }),
    ).rejects.toThrow('로그인이 필요합니다');
  });
});

// ── 기록 조회 ───────────────────────────────────────────────

describeDb('spentUntil', () => {
  it('sums the month from day 1 to that day, live entries only, clamped to the month length', async () => {
    await entry('2026-02-01', 1_000, null);
    await entry('2026-02-15', 2_000, null);
    await entry('2026-02-28', 4_000, null);
    await entry('2026-02-10', 8_000, null, '식비', { deleted: true });
    await entry('2026-03-01', 16_000, null);
    expect(await spentUntil('2026-02', 15)).toBe(3_000);
    expect(await spentUntil('2026-02', 31)).toBe(7_000);
    expect(await spentUntil('2026-02', 0)).toBe(1_000);
    expect(await spentUntil('2025-02', 31)).toBe(0);
  });
});

describeDb('memoSuggestionsByCategory', () => {
  it('ranks memos by count then recency per category, last 180 days, live and non-empty only', async () => {
    setToday('2026-11-28T03:00:00Z');
    await entry('2026-11-01', 1, '점심');
    await entry('2026-11-02', 1, '점심');
    await entry('2026-11-03', 1, '저녁');
    await entry('2026-11-20', 1, '야식');
    await entry('2026-11-21', 1, '야식');
    await entry('2026-11-22', 1, '숨김', '식비', { deleted: true });
    await entry('2026-11-22', 1, '');
    await entry('2026-01-01', 1, '오래됨');
    await entry('2026-11-05', 1, '아메리카노', '카페·간식');
    await entry('2026-11-06', 1, '병원', '생활·미용');
    await q(`UPDATE category SET hidden_at = NOW() WHERE name = '생활·미용'`);
    const out = await memoSuggestionsByCategory(8);
    expect(out[await idOf('category', '식비')]).toEqual(['야식', '점심', '저녁']);
    expect(out[await idOf('category', '카페·간식')]).toEqual(['아메리카노']);
    expect(Object.keys(out)).toHaveLength(2);
    expect((await memoSuggestionsByCategory(1))[await idOf('category', '식비')]).toEqual(['야식']);
  });
});

describeDb('searchEntries', () => {
  it('finds memo, category name and method name across months, newest first, live only', async () => {
    const a = await entry('2025-01-03', 4_500, '스타벅스 라떼', '카페·간식');
    const b = await entry('2026-09-01', 12_000, '점심', '식비', { method: '수협' });
    await entry('2026-09-02', 9_000, '스타벅스', '카페·간식', { deleted: true });
    expect((await searchEntries('스타벅스')).map((e) => e.id)).toEqual([a]);
    expect((await searchEntries('카페')).map((e) => e.id)).toEqual([a]);
    expect((await searchEntries('수협')).map((e) => e.id)).toEqual([b]);
    expect((await searchEntries('  ')).length).toBe(0);
    const [row] = await searchEntries('스타벅스');
    expect(row).toMatchObject({
      occurred_on: '2025-01-03',
      category_name: '카페·간식',
      amount: 4_500,
    });
  });

  it('treats % and _ in the query as plain characters', async () => {
    const pct = await entry('2026-09-01', 1_000, '할인 10%');
    const under = await entry('2026-09-02', 1_000, 'a_b');
    await entry('2026-09-03', 1_000, '할인 100원');
    await entry('2026-09-04', 1_000, 'axb');
    expect((await searchEntries('10%')).map((e) => e.id)).toEqual([pct]);
    expect((await searchEntries('a_b')).map((e) => e.id)).toEqual([under]);
    expect((await searchEntries('%')).map((e) => e.id)).toEqual([pct]);
    expect((await searchEntries('!')).length).toBe(0);
  });

  it('matches an exact amount for a digits-only query, commas allowed, besides memo text', async () => {
    const exact = await entry('2026-09-01', 8_500, '점심');
    const inMemo = await entry('2026-09-02', 1_000, '8500원 쿠폰');
    await entry('2026-09-03', 85_000, '비싼 점심');
    expect((await searchEntries('8,500')).map((e) => e.id)).toEqual([exact]);
    expect((await searchEntries('8500')).map((e) => e.id).sort()).toEqual([exact, inMemo].sort());
  });

  it('honours the limit', async () => {
    for (let i = 1; i <= 5; i++) await entry(`2026-09-0${i}`, 1_000, '반복');
    expect(await searchEntries('반복', 2)).toHaveLength(2);
    expect((await searchEntries('반복', 2))[0].occurred_on).toBe('2026-09-05');
  });
});

describeDb('categoryStatsOf', () => {
  it('returns total and count per category for the month, matching the pure fold', async () => {
    await entry('2026-09-01', 1_000, null);
    await entry('2026-09-02', 2_000, null);
    await entry('2026-09-03', 500, null, '교통');
    await entry('2026-09-04', 9_000, null, '교통', { deleted: true });
    await entry('2026-10-01', 7_000, null);
    const stats = await categoryStatsOf('2026-09');
    expect(stats.get(await idOf('category', '식비'))).toEqual({ total: 3_000, count: 2 });
    expect(stats.get(await idOf('category', '교통'))).toEqual({ total: 500, count: 1 });
    expect(categoryStatsFrom(await getEntries('2026-09'))).toEqual(stats);
  });

  it('getEntries carries the category hue, also for a hidden category', async () => {
    await entry('2026-09-01', 1_000, null, '교통');
    await q(`UPDATE category SET hidden_at = NOW() WHERE name = '교통'`);
    const [row] = await getEntries('2026-09');
    expect(row.category_hue).toBe(
      (await one<{ hue: number }>(`SELECT hue FROM category WHERE name = '교통'`)).hue,
    );
  });
});

describeDb('getEntryContext', () => {
  it('bundles what the entry sheet needs, with the variable group method as default', async () => {
    setToday('2026-09-15T03:00:00Z');
    await entry('2026-09-01', 300_000, '장보기', '장보기');
    const ctx = await getEntryContext('2026-09');
    expect(ctx.defaultMethodId).toBe(await idOf('method', '수협'));
    expect(ctx.categories.every((c) => !c.hidden_at)).toBe(true);
    expect(ctx.methods.length).toBeGreaterThan(0);
    expect(ctx.budgetLeft).toBe(500_000);
    expect(ctx.memos[await idOf('category', '장보기')]).toEqual(['장보기']);
    expect(ctx.order[0]).toBe(await idOf('category', '장보기'));
  });
});

// ── 일정 상태 ───────────────────────────────────────────────

describeDb('calendar source status', () => {
  it('derives ok, error and disconnected, and lists disconnected sources too', async () => {
    await q(
      `INSERT INTO calendar_source (book_id, owner, provider, account, credential, color, sort_order, sync_error)
       VALUES (1, '가', 'google', 'a', 'tok', '#5b8def', 0, NULL),
              (1, '나', 'google', 'b', 'tok', '#c98ba0', 10, '토큰 만료'),
              (1, '다', 'naver', 'c', NULL, '#7a9e7e', 20, NULL)`,
    );
    const s = await getSources();
    expect(s.map((x) => [x.owner, x.status, x.connected])).toEqual([
      ['가', 'ok', 1],
      ['나', 'error', 1],
      ['다', 'disconnected', 0],
    ]);
  });

  it('reads synced_at as a UTC string so a sync 23 hours ago is still fresh in Asia/Seoul', async () => {
    const id = await insertId(
      `INSERT INTO calendar_source (book_id, owner, provider, account, credential, color, sort_order, synced_at, synced_year)
       VALUES (1, '가', 'google', 'a', 'tok', '#5b8def', 0, UTC_TIMESTAMP() - INTERVAL 23 HOUR, '2026')`,
    );
    const [src] = (await getSources()).filter((x) => x.id === id);
    expect(src.synced_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(needsSync([src], '2026')).toBe(false);
  });
});

// ── 허브 ────────────────────────────────────────────────────

describeDb('walletSummary', () => {
  const now = new Date('2026-09-10T03:00:00Z'); // KST 9월 10일 12:00

  it('says how much is left, today total and count, and tomorrow payments', async () => {
    await entry('2026-09-01', 100_000, null);
    await entry('2026-09-10', 17_300, null);
    await entry('2026-09-10', 2_700, null);
    await entry('2026-09-11', 50_000, null); // 앞날로 잡은 기록도 센다 - 가계부 홈과 같은 정의
    await entry('2026-10-01', 70_000, null); // 다음 달 것은 안 센다
    const s = await walletSummary({ now });
    // 예산 80만 - 17만 = 63만
    expect(s).toEqual({
      headline: '생활비 63만 남음',
      tone: 'ok',
      lines: ['오늘 −20,000 · 2건', '내일 결제 3건 · 20.5만'],
    });
  });

  it('turns negative over budget and says no entry today', async () => {
    await entry('2026-09-02', 1_037_000, null);
    const s = await walletSummary({ now: new Date('2026-09-02T15:30:00Z') }); // KST 9월 3일
    expect(s.headline).toBe('생활비 23.7만 넘음');
    expect(s.tone).toBe('neg');
    expect(s.lines[0]).toBe('오늘 기록 없음');
  });

  it('counts payments due on the last day (pay_day 32) and looks into next month for tomorrow', async () => {
    const id = await itemIdOf('주택청약', null);
    await q(`UPDATE plan_item SET pay_day = 32 WHERE id = ?`, [id]);
    const lastDay = await walletSummary({ now: new Date('2026-09-30T03:00:00Z') });
    expect(lastDay.lines[1]).toBe('오늘 결제 1건 · 2만');
    // 9월 30일의 내일 = 10월 1일. 사이드프로젝트(1일 4만)가 잡힌다
    await q(`UPDATE plan_item SET pay_day = 5 WHERE id = ?`, [id]);
    const s = await walletSummary({ now: new Date('2026-09-30T03:00:00Z') });
    expect(s.lines[1]).toMatch(/^내일 결제 \d+건/);
  });

  it('says the same remaining amount as the wallet (getEntryContext.budgetLeft)', async () => {
    setToday('2026-09-10T03:00:00Z');
    await entry('2026-09-03', 120_000, null);
    await entry('2026-09-28', 30_000, null);
    const ctx = await getEntryContext('2026-09');
    expect((await walletSummary({ now })).headline).toBe(
      `생활비 ${ctx.budgetLeft / 10_000}만 남음`,
    );
  });

  it('uses the shared budgetState wording and never says 0만 넘음', async () => {
    for (const [spent, headline, tone] of [
      [800_300, '생활비 0만 남음', 'ok'], // 300원 넘었지만 만원 한 자리로 0 - 남음 쪽
      [799_600, '생활비 0만 남음', 'ok'],
      [800_000, '생활비 0만 남음', 'ok'],
      [800_600, '생활비 0.1만 넘음', 'neg'],
      [799_400, '생활비 0.1만 남음', 'ok'],
    ] as const) {
      await q(`DELETE FROM entry`);
      await entry('2026-09-02', spent, null);
      expect(await walletSummary({ now }), String(spent)).toMatchObject({ headline, tone });
    }
  });

  it('is muted without a budget', async () => {
    await q(`UPDATE plan_group SET is_variable = 0`);
    expect((await walletSummary({ now })).tone).toBe('muted');
  });
});

describeDb('scheduleSummary', () => {
  async function source(over = '') {
    return insertId(
      `INSERT INTO calendar_source (book_id, owner, provider, account, credential, color, sort_order, synced_at, synced_year)
       VALUES (1, '가람', 'google', 'a', ${over || "'tok'"}, '#5b8def', 0, UTC_TIMESTAMP(), '2026')`,
    );
  }
  async function event(
    s: number,
    uid: string,
    on: string,
    at: string | null,
    end: string | null,
    title = uid,
  ) {
    await q(
      `INSERT INTO calendar_event (source_id, uid, title, starts_on, ends_on, starts_at, ends_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [s, uid, title, on, on, at, end],
    );
  }

  it('asks to connect a calendar when there is none', async () => {
    expect(await scheduleSummary()).toEqual({
      headline: '캘린더를 연결하세요',
      tone: 'muted',
      lines: [],
      href: '/schedule/settings',
    });
  });

  it('counts today and lists up to two remaining, all-day first', async () => {
    const s = await source();
    await event(s, 'a', '2026-09-10', '09:00:00', '09:30:00', '아침');
    await event(s, 'b', '2026-09-10', '10:30:00', '11:00:00', '치과');
    await event(s, 'c', '2026-09-10', null, null, '친구 결혼식');
    await event(s, 'd', '2026-09-10', '19:00:00', '21:00:00', '저녁');
    // KST 10:00
    const r = await scheduleSummary({ now: new Date('2026-09-10T01:00:00Z') });
    expect(r.headline).toBe('오늘 일정 4건');
    expect(r.tone).toBe('ok');
    expect(r.lines).toEqual(['종일 친구 결혼식 · 10:30 치과']);
  });

  it('shows the next event when today is over, and never syncs', async () => {
    const s = await source();
    await event(s, 'a', '2026-09-10', '09:00:00', '09:30:00', '아침');
    await event(s, 'n', '2026-12-02', '19:00:00', '20:00:00', '저녁 약속');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const r = await scheduleSummary({ now: new Date('2026-09-10T13:00:00Z') }); // KST 22:00
    vi.unstubAllGlobals();
    expect(r.lines).toEqual(['다음: 12/2 19:00 저녁 약속']);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('is muted with no event today, warns about a disconnected source, and never says how old the sync is', async () => {
    await source();
    await insertId(
      `INSERT INTO calendar_source (book_id, owner, provider, account, credential, color, sort_order, synced_at)
       VALUES (1, '나래', 'naver', 'n', NULL, '#c98ba0', 10, NULL)`,
    );
    await q(
      `UPDATE calendar_source SET synced_at = UTC_TIMESTAMP() - INTERVAL 3 HOUR WHERE owner = '가람'`,
    );
    const r = await scheduleSummary();
    expect(r.headline).toBe('오늘 일정 없음');
    expect(r.tone).toBe('muted');
    // 가져온 지 얼마나 됐는지(`3시간 전 기준`)는 허브에서 뺐다
    expect(r.lines.join(' ')).not.toMatch(/기준/);
    expect(r.alert).toBe('나래 연결 끊김');
  });
});

describeDb('getHubCard', () => {
  it('runs the registered summary, and gives null for an area without one', async () => {
    expect((await getHubCard('schedule'))?.headline).toBe('캘린더를 연결하세요');
    expect((await getHubCard('wallet'))?.headline).toMatch(/생활비|예산/);
    expect(await getHubCard('unknown')).toBeNull();
  });

  it('turns a slow or failing summary into a muted card without blocking the others', async () => {
    const orig = { ...SUMMARIES };
    SUMMARIES.wallet = () => new Promise(() => {});
    SUMMARIES.schedule = async () => {
      throw new Error('boom');
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const t0 = Date.now();
      const cards = await Promise.all([
        getHubCard('wallet', undefined, 50),
        getHubCard('schedule', undefined, 50),
      ]);
      expect(Date.now() - t0).toBeLessThan(1000);
      for (const c of cards)
        expect(c).toEqual({ headline: '불러오지 못했습니다', tone: 'muted', lines: [] });
      expect(await getHubCard('nope')).toBeNull();
    } finally {
      Object.assign(SUMMARIES, orig);
      warn.mockRestore();
    }
  });

  it('reads through the given Db', async () => {
    expect((await walletSummary({ db })).headline).toBeTruthy();
  });
});

describeDb('getUpcoming crosses month and year ends', () => {
  const show = (list: { ymd: string; name: string }[]) => list.map((u) => `${u.ymd} ${u.name}`);

  it('Dec 28 to Jan 3 picks December from the December plan and January from the January plan', async () => {
    expect(show(await getUpcoming('2026-12-28', 6))).toEqual([
      '2026-12-29 넷플릭스',
      '2027-01-01 사이드프로젝트',
    ]);
    const wider = show(await getUpcoming('2026-12-28', 9));
    expect(wider.slice(0, 2)).toEqual(['2026-12-29 넷플릭스', '2027-01-01 사이드프로젝트']);
    expect(wider.every((x) => x >= '2026-12-28' && x <= '2027-01-06~')).toBe(true);
    expect(wider.filter((x) => x.startsWith('2027-01-06')).length).toBeGreaterThan(1);
  });

  it('drops payments already passed today and items skipped that month, and carries ids and amounts', async () => {
    const netflix = await idOf('plan_item', '넷플릭스');
    expect(show(await getUpcoming('2026-12-30', 2))).toEqual(['2027-01-01 사이드프로젝트']);
    await q(`INSERT INTO plan_override (item_id, ym, skipped) VALUES (?, '2026-12', 1)`, [netflix]);
    expect(show(await getUpcoming('2026-12-28', 6))).toEqual(['2027-01-01 사이드프로젝트']);
    const [u] = await getUpcoming('2027-01-01', 0);
    expect(u).toEqual({
      itemId: await idOf('plan_item', '사이드프로젝트'),
      ymd: '2027-01-01',
      name: '사이드프로젝트',
      method: '현금',
      amount: 40_000,
    });
  });

  it('resolves pay_day 32 to the last day of each month, February included', async () => {
    const id = await itemIdOf('주택청약', null);
    await q(`UPDATE plan_item SET pay_day = 32 WHERE id = ?`, [id]);
    // 넷플릭스(29일)도 2월에는 28일로 당겨진다
    expect(show(await getUpcoming('2027-02-26', 5))).toEqual([
      '2027-02-28 넷플릭스',
      '2027-02-28 주택청약',
      '2027-03-01 사이드프로젝트',
    ]);
    expect(show(await getUpcoming('2028-02-28', 2))).toEqual([
      '2028-02-29 넷플릭스',
      '2028-02-29 주택청약',
      '2028-03-01 사이드프로젝트',
    ]);
  });

  it('the hub sees tomorrow across the month end (11/30 -> 12/1)', async () => {
    const s = await walletSummary({ now: new Date('2026-11-30T03:00:00Z') });
    expect(s.lines[1]).toBe('내일 결제 1건 · 4만');
  });
});

describeDb('saveItem writes plan_amount only when the amount changed', () => {
  async function save(over: Partial<Parameters<typeof A.saveItem>[0]>) {
    const id = await idOf('plan_item', '넷플릭스');
    return unwrap(
      await A.saveItem({
        id,
        groupId: await idOf('plan_group', '생활비 고정'),
        name: '넷플릭스',
        amount: 27_000,
        payDay: 29,
        startYm: null,
        endYm: null,
        memo: null,
        accrues: false,
        loanId: null,
        onlyThisMonth: false,
        ym: '2026-09',
        ...over,
      }),
    );
  }
  // 이름을 바꾸는 테스트가 있어 이름이 아니라 결제일(29일, 시드에 넷플릭스 하나)로 찾는다
  const amounts = async () =>
    q(
      `SELECT from_ym, amount FROM plan_amount
        WHERE item_id = (SELECT id FROM plan_item WHERE pay_day = 29) ORDER BY from_ym`,
    );

  it('a name-only edit adds no plan_amount row', async () => {
    const before = await amounts();
    await save({ name: '넷플릭스2' });
    expect(await amounts()).toEqual(before);
    expect(
      await one(`SELECT name FROM plan_item WHERE id = ?`, [await idOf('plan_item', '넷플릭스2')]),
    ).toEqual({
      name: '넷플릭스2',
    });
  });

  it('compares with the amount in force that month, not the original amount', async () => {
    const id = await idOf('plan_item', '넷플릭스');
    await q(`INSERT INTO plan_amount (item_id, from_ym, amount) VALUES (?, '2026-07', 30000)`, [
      id,
    ]);
    const before = await amounts();
    await save({ amount: 30_000 }); // 7월부터 3만이 이미 평소 금액
    expect(await amounts()).toEqual(before);
    await save({ amount: 27_000 }); // 처음 금액으로 되돌리는 것은 바뀐 것이다
    expect(await amounts()).toEqual([...before, { from_ym: '2026-09', amount: 27_000 }]);
  });

  it('always clears that month override when saved without onlyThisMonth, even with the same amount', async () => {
    const id = await idOf('plan_item', '넷플릭스');
    await q(`INSERT INTO plan_override (item_id, ym, amount) VALUES (?, '2026-09', 1)`, [id]);
    const before = await amounts();
    await save({});
    expect(await q(`SELECT * FROM plan_override WHERE item_id = ?`, [id])).toEqual([]);
    expect(await amounts()).toEqual(before);
  });
});
