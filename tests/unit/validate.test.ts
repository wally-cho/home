import { describe, expect, it } from 'vitest';
import {
  ENTRY_MAX,
  InputError,
  PLAN_MAX,
  isYmd,
  name,
  nonNegativeInt,
  parseEntryInput,
  parseGroupInput,
  parseId,
  parseItemInput,
  planAmount,
  text,
  ym,
} from '@/lib/validate';

// 메시지 문구는 바뀔 수 있어 보지 않는다. 막는가(InputError) 통과시키는가만 본다

describe('isYmd', () => {
  it.each(['2026-09-06', '2028-02-29', '2026-12-31'])('accepts the real date %s', (v) => {
    expect(isYmd(v)).toBe(true);
  });

  it.each(['2026-02-29', '2026-02-30', '2026-13-01', '2026-9-6', '20260906', '', null, 20260906])(
    'rejects %s',
    (v) => {
      expect(isYmd(v)).toBe(false);
    },
  );
});

describe('ym', () => {
  it('passes a valid month', () => {
    expect(ym('2026-09')).toBe('2026-09');
  });

  it.each(['2026-9', '2026-13', 202609, null])('rejects %s', (v) => {
    expect(() => ym(v)).toThrow(InputError);
  });
});

describe('text', () => {
  it('trims and returns null for blank or missing text', () => {
    expect(text('  점심 ', 40, '메모')).toBe('점심');
    expect(text('   ', 40, '메모')).toBeNull();
    expect(text(undefined, 40, '메모')).toBeNull();
    expect(text(null, 40, '메모')).toBeNull();
  });

  it('counts characters, not UTF-16 units, so emoji fit the limit', () => {
    expect(text('🍜🍜', 2, '메모')).toBe('🍜🍜');
  });

  it('refuses text over the limit instead of silently cutting it', () => {
    expect(() => text('가나다', 2, '메모')).toThrow(InputError);
  });

  it('refuses a non-string', () => {
    expect(() => text(5, 40, '메모')).toThrow(InputError);
  });
});

describe('name', () => {
  it('trims and cuts to the limit', () => {
    expect(name('  가나다라  ', 3)).toBe('가나다');
  });

  it('refuses a blank or non-string name', () => {
    expect(() => name('  ', 12)).toThrow(InputError);
    expect(() => name(undefined, 12)).toThrow(InputError);
  });
});

describe('planAmount', () => {
  it('allows zero for a placeholder item', () => {
    expect(planAmount(0)).toBe(0);
  });

  it('rounds to whole won', () => {
    expect(planAmount(1234.5)).toBe(1235);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, '100', null])('refuses %s', (v) => {
    expect(() => planAmount(v)).toThrow(InputError);
  });

  it('refuses more than the plan maximum', () => {
    expect(planAmount(PLAN_MAX)).toBe(PLAN_MAX);
    expect(() => planAmount(PLAN_MAX + 1)).toThrow(InputError);
  });
});

describe('nonNegativeInt / parseId', () => {
  it('accepts zero and positive integers', () => {
    expect(nonNegativeInt(0, 'x')).toBe(0);
    expect(nonNegativeInt(30_000_000, 'x')).toBe(30_000_000);
  });

  it.each([-1, 1.5, '3', null])('nonNegativeInt refuses %s', (v) => {
    expect(() => nonNegativeInt(v, 'x')).toThrow(InputError);
  });

  it('parseId accepts positive integers only', () => {
    expect(parseId(7, '항목')).toBe(7);
    expect(() => parseId(0, '항목')).toThrow(InputError);
    expect(() => parseId('7', '항목')).toThrow(InputError);
  });
});

describe('parseEntryInput', () => {
  const ok = {
    amount: 8_500,
    categoryId: 1,
    methodId: 2,
    occurredOn: '2026-09-06',
    memo: ' 점심 ',
  };

  it('normalises a valid entry', () => {
    expect(parseEntryInput(ok)).toEqual({
      amount: 8_500,
      categoryId: 1,
      methodId: 2,
      occurredOn: '2026-09-06',
      memo: '점심',
    });
  });

  it('allows a missing method and memo', () => {
    expect(parseEntryInput({ ...ok, methodId: undefined, memo: undefined })).toMatchObject({
      methodId: null,
      memo: null,
    });
  });

  it.each([
    ['zero amount', { amount: 0 }],
    ['fractional amount', { amount: 1.5 }],
    ['amount over the column check', { amount: ENTRY_MAX + 1 }],
    ['impossible date', { occurredOn: '2026-02-30' }],
    ['missing category', { categoryId: null }],
    ['bad method id', { methodId: -1 }],
    ['memo over 40 characters', { memo: 'x'.repeat(41) }],
  ])('refuses %s', (_, over) => {
    expect(() => parseEntryInput({ ...ok, ...over })).toThrow(InputError);
  });
});

describe('parseItemInput', () => {
  const ok = {
    id: null,
    groupId: 3,
    name: ' 보험 ',
    amount: 33_000,
    payDay: 32,
    startYm: '2026-06',
    endYm: '2027-05',
    memo: null,
    accrues: true,
    loanId: null,
    onlyThisMonth: false,
    ym: '2026-09',
  };

  it('normalises a valid item and keeps pay day 32 (the last day)', () => {
    expect(parseItemInput(ok)).toEqual({ ...ok, name: '보험' });
  });

  it('treats blank months as open-ended and only literal true as true', () => {
    const r = parseItemInput({
      ...ok,
      startYm: '',
      endYm: undefined,
      accrues: 'yes',
      onlyThisMonth: 1,
      payDay: null,
    });
    expect(r).toMatchObject({
      startYm: null,
      endYm: null,
      accrues: false,
      onlyThisMonth: false,
      payDay: null,
    });
  });

  it.each([
    ['pay day 0', { payDay: 0 }],
    ['pay day 33', { payDay: 33 }],
    ['malformed start month', { startYm: '2026-6' }],
    ['end before start', { startYm: '2026-09', endYm: '2026-08' }],
    ['negative amount', { amount: -1 }],
    ['name over 12 characters', { name: 'x'.repeat(13) }],
    ['malformed current month', { ym: '2026/09' }],
    ['missing group', { groupId: undefined }],
  ])('refuses %s', (_, over) => {
    expect(() => parseItemInput({ ...ok, ...over })).toThrow(InputError);
  });
});

describe('parseGroupInput', () => {
  it('normalises a valid group', () => {
    expect(
      parseGroupInput({
        id: 4,
        name: ' 반려동물 ',
        methodId: null,
        isVariable: true,
        kind: 'expense',
      }),
    ).toEqual({
      id: 4,
      name: '반려동물',
      methodId: null,
      isVariable: true,
      kind: 'expense',
    });
  });

  it('refuses an unknown kind', () => {
    expect(() =>
      parseGroupInput({ id: null, name: 'x', methodId: null, isVariable: false, kind: 'saving' }),
    ).toThrow(InputError);
  });
});
