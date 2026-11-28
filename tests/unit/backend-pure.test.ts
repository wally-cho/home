import { describe, expect, it, vi } from 'vitest';
import { accruedOf, foldPlan, upcomingFrom, type AccrualRow } from '@/lib/plan';
import { foldLoans, type LoanSummaryRow } from '@/lib/loans';
import { likeOf } from '@/lib/entries';
import { hueFixes, nextHue, type HueRow } from '@/lib/writes';
import { unwrap } from '@/lib/result';
import { absolute, expandInWindow, findCalendars } from '@/lib/caldav';
import type { PlanRow, ScheduleRow } from '@/lib/types';

const acc = (over: Partial<AccrualRow>): AccrualRow => ({
  item_id: 1,
  base: 100,
  start_ym: '2026-01',
  end_ym: null,
  src: 'a',
  ym: null,
  amount: null,
  skipped: 0,
  ...over,
});

describe('accruedOf', () => {
  it('counts the base amount for an item with no history (the LEFT JOIN null row)', () => {
    expect(accruedOf([acc({})], '2026-03').get(1)).toBe(300);
  });

  it('uses the latest change at or before each month even when rows come unsorted', () => {
    const rows = [
      acc({ ym: '2026-03', amount: 300 }),
      acc({ ym: '2026-02', amount: 200 }),
      acc({ src: 'o', ym: '2026-04', amount: null, skipped: 1 }),
      acc({ src: 'o', ym: '2026-05', amount: 7, skipped: 0 }),
    ];
    // 1월 100 + 2월 200 + 3월 300 + 4월 건너뜀 + 5월 7 + 6월 300
    expect(accruedOf(rows, '2026-06').get(1)).toBe(907);
  });

  it('stops at the end month and skips items without a start', () => {
    const out = accruedOf(
      [acc({ end_ym: '2026-02' }), acc({ item_id: 2, start_ym: null })],
      '2026-12',
    );
    expect(out.get(1)).toBe(200);
    expect(out.has(2)).toBe(false);
  });
});

describe('foldPlan', () => {
  const row = (over: Partial<PlanRow>): PlanRow => ({
    group_id: 1,
    kind: 'expense',
    group_name: '그룹',
    is_variable: 0,
    rail: 'save',
    group_method: null,
    item_id: 1,
    item_name: null,
    base_amount: 10,
    amount: 10,
    regular_amount: 10,
    overridden: 0,
    skipped: 0,
    pay_day: null,
    start_ym: null,
    end_ym: null,
    memo: null,
    accrues: 0,
    loan_id: null,
    loan_suggestion: null,
    method_id: null,
    ...over,
  });

  it('groups rows in query order, counts a skipped item as zero and attaches accruals', () => {
    const groups = foldPlan(
      [
        row({ group_id: 2, item_id: 5, amount: 40 }),
        row({ group_id: 1, item_id: 6, amount: 30, skipped: 1, overridden: 1 }),
        row({ group_id: 2, item_id: 7, amount: 2, accrues: 1, loan_suggestion: 99 }),
      ],
      new Map([[7, 500]]),
    );
    expect(groups.map((g) => [g.id, g.sum])).toEqual([
      [2, 42],
      [1, 0],
    ]);
    expect(groups[0].items[1]).toMatchObject({ accrued: 500, accrues: true, loanSuggestion: 99 });
    expect(groups[1].items[0]).toMatchObject({
      amount: 0,
      regularAmount: 10,
      skipped: true,
      overridden: true,
    });
  });
});

describe('foldLoans', () => {
  const sched = (loan_id: number, ym: string, total: number): ScheduleRow => ({
    loan_id,
    seq: 1,
    ym,
    due_date: `${ym}-08`,
    business_date: null,
    total,
    principal: 0,
    interest: 0,
    balance: 0,
  });
  const loan = (over: Partial<LoanSummaryRow>): LoanSummaryRow => ({
    id: 1,
    name: '대출',
    note: null,
    monthly: null,
    balance: null,
    sort_order: 0,
    n: 0,
    end_ym: null,
    last_balance: null,
    first_principal: null,
    ...over,
  });

  it('keeps each loan to its own rows and reads this and next month', () => {
    const out = foldLoans(
      [
        loan({ id: 1, n: 2, end_ym: '2026-10', last_balance: 5 }),
        loan({ id: 2, monthly: 75_000, balance: 30_000_000 }),
      ],
      [sched(1, '2026-09', 10), sched(1, '2026-10', 11)],
      '2026-09',
    );
    expect(out[0]).toMatchObject({
      flat: false,
      thisMonth: 10,
      nextMonth: 11,
      balance: 5,
      count: 2,
      endYm: '2026-10',
    });
    expect(out[0].rows).toHaveLength(2);
    expect(out[1]).toMatchObject({
      flat: true,
      thisMonth: 75_000,
      nextMonth: null,
      balance: 30_000_000,
      rows: [],
    });
  });
});

describe('nextHue', () => {
  it('takes the smallest hue no visible category uses, never 6', () => {
    expect(nextHue([])).toBe(0);
    expect(nextHue([0, 1, 2, 3, 4, 5])).toBe(7);
    expect(nextHue([1, 0, 6])).toBe(2);
  });

  it('falls back to the least used hue when all seven are taken', () => {
    expect(nextHue([0, 1, 2, 3, 4, 5, 7])).toBe(0);
    expect(nextHue([0, 0, 1, 2, 3, 4, 5, 7])).toBe(1);
  });
});

describe('likeOf', () => {
  it('escapes the wildcards and the escape character itself', () => {
    expect(likeOf('10%_!')).toBe('%10!%!_!!%');
  });
});

describe('weekly interval honours WKST', () => {
  const ev = (rrule: string) => ({
    uid: 'u',
    title: 't',
    starts_on: '2026-09-02',
    ends_on: '2026-09-02',
    starts_at: null,
    ends_at: null,
    location: null,
    rrule,
    exdates: [],
    recurrenceId: null,
  });
  const days = (rrule: string) =>
    expandInWindow([ev(rrule)], '2026-09-01', '2026-09-20').events.map((e) => e.starts_on);

  it('with WKST=SU a Sunday after a Wednesday start is already the next week', () => {
    expect(days('FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,WE;WKST=SU')).toEqual([
      '2026-09-02',
      '2026-09-13',
      '2026-09-16',
    ]);
  });

  it('with the default WKST=MO that Sunday is still the first week', () => {
    expect(days('FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,WE')).toEqual([
      '2026-09-02',
      '2026-09-06',
      '2026-09-16',
      '2026-09-20',
    ]);
  });
});

describe('hueFixes', () => {
  const r = (id: number, hue: number, is_fallback: 0 | 1 = 0, hidden: 0 | 1 = 0): HueRow => ({
    id,
    hue,
    is_fallback,
    hidden,
  });

  it('leaves a clean list alone', () => {
    expect(hueFixes([r(1, 0), r(2, 1), r(9, 6, 1)], null)).toEqual(new Map());
  });

  it('gives a non-fallback row stuck on 6 (an old insert) the next free hue', () => {
    expect(hueFixes([r(1, 0), r(2, 6), r(9, 6, 1)], null)).toEqual(new Map([[2, 1]]));
  });

  it('moves the just-unhidden row, not the one that was already visible', () => {
    // 3이 숨김에서 풀렸는데 0을 갖고 있다. 1(식비, 0)이 앞이지만 비켜서는 쪽은 3이다
    expect(hueFixes([r(3, 0), r(1, 0), r(2, 1)], 3)).toEqual(new Map([[3, 2]]));
  });

  it('puts the fallback back on 6 and ignores collisions among hidden rows', () => {
    expect(hueFixes([r(1, 0), r(5, 0, 0, 1), r(6, 0, 0, 1), r(9, 2, 1)], null)).toEqual(
      new Map([[9, 6]]),
    );
  });

  it('gives a hidden row stuck on 6 a hue the visible ones do not use', () => {
    expect(hueFixes([r(1, 0), r(5, 6, 0, 1)], null)).toEqual(new Map([[5, 1]]));
  });
});

describe('unwrap', () => {
  it('returns the data of a success and throws the message of a failure', () => {
    expect(unwrap({ ok: true, data: { id: 3 } })).toEqual({ id: 3 });
    expect(unwrap({ ok: true, data: undefined })).toBeUndefined();
    expect(() => unwrap({ ok: false, error: '금액을 넣어주세요' })).toThrow('금액을 넣어주세요');
  });
});

describe('upcomingFrom carries the item id and the full date', () => {
  it('so a payment row can open that item', () => {
    const groups = foldPlan(
      [
        {
          group_id: 1,
          kind: 'expense',
          group_name: '고정',
          is_variable: 0,
          rail: 'save',
          group_method: null,
          item_id: 42,
          item_name: '넷플릭스',
          base_amount: 1,
          amount: 1,
          regular_amount: 1,
          overridden: 0,
          skipped: 0,
          pay_day: 29,
          start_ym: null,
          end_ym: null,
          memo: null,
          accrues: 0,
          loan_id: null,
          loan_suggestion: null,
          method_id: null,
        },
      ],
      new Map(),
    );
    expect(upcomingFrom([{ ym: '2026-09', groups }], '2026-09-27', 7)).toEqual([
      { itemId: 42, ymd: '2026-09-29', name: '넷플릭스', method: null, amount: 1 },
    ]);
  });
});

describe('CalDAV hrefs stay on the Naver origin', () => {
  it('resolves relative and same-origin hrefs', () => {
    expect(absolute('/caldav/me/calendar/')).toBe(
      'https://caldav.calendar.naver.com/caldav/me/calendar/',
    );
    expect(absolute('https://caldav.calendar.naver.com/x/')).toBe(
      'https://caldav.calendar.naver.com/x/',
    );
  });

  it.each([
    'https://evil.example/caldav/',
    '//evil.example/caldav/',
    'http://caldav.calendar.naver.com/x/',
    'https://caldav.calendar.naver.com.evil.example/x/',
    'https://caldav.calendar.naver.com:8443/x/',
  ])('refuses %s so the Basic credentials never leave Naver', (href) => {
    expect(() => absolute(href)).toThrow('다른 서버 주소');
  });
});

describe('findCalendars never follows an href to another server', () => {
  it('stops before sending the credentials anywhere but Naver', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        urls.push(String(input));
        return new Response(
          `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:"><D:response><D:propstat><D:prop>
           <D:current-user-principal><D:href>https://evil.example/principals/me/</D:href></D:current-user-principal>
           </D:prop></D:propstat></D:response></D:multistatus>`,
          { status: 207 },
        );
      }),
    );
    try {
      await expect(findCalendars({ id: 'me', password: 'app-pw' })).rejects.toThrow(
        '다른 서버 주소',
      );
      expect(urls).toEqual(['https://caldav.calendar.naver.com/']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
