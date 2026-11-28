import { describe, expect, it } from 'vitest';
import { byDayOf, spentOf } from '@/lib/entries';
import type { EntryRow } from '@/lib/types';

// spentOf와 byDayOf는 금액과 날짜만 읽는다. 행 타입에 필드가 늘어도 깨지지 않게 캐스팅한다
function entry(occurred_on: string, amount: number): EntryRow {
  return {
    id: 1,
    amount,
    occurred_on,
    memo: null,
    category_id: 1,
    category_name: '식비',
    method_id: null,
    method_name: null,
  } as EntryRow;
}

describe('spentOf', () => {
  it('sums the amounts', () => {
    expect(spentOf([entry('2026-08-01', 8_500), entry('2026-08-02', 12_000)])).toBe(20_500);
  });

  it('is 0 for no entries', () => {
    expect(spentOf([])).toBe(0);
  });

  it('adds numerically even if the driver hands back numeric strings', () => {
    const e = entry('2026-08-01', 0);
    (e as unknown as { amount: string }).amount = '1500';
    expect(spentOf([e, entry('2026-08-02', 500)])).toBe(2_000);
  });
});

describe('byDayOf (daily totals)', () => {
  it('groups entries by day of month', () => {
    const m = byDayOf([
      entry('2026-08-07', 1_000),
      entry('2026-08-07', 2_000),
      entry('2026-08-31', 500),
    ]);
    expect(Object.fromEntries(m)).toEqual({ 7: 3_000, 31: 500 });
  });
});
