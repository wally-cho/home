import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MONTH_COOKIE,
  dayOf,
  daysInMonth,
  dowOf,
  firstDow,
  isYm,
  monthRange,
  monthsBetween,
  parseYm,
  payDayOf,
  pickYm,
  shiftYm,
  today,
  ymOf,
} from '@/lib/month';

afterEach(() => {
  vi.useRealTimers();
});

// 요일 기대값은 손으로 셌다 - 2026-01-01은 목요일이다.
//   2026-02-01 = 1/1 + 31일 -> 일요일
//   2026-09-01 = 1/1 + 243일 -> 화요일
//   2026-11-01 = 1/1 + 304일 -> 일요일

describe('today (KST)', () => {
  it('is already the next day in Korea at 00:30 KST while UTC is still the previous day', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-31T15:30:00Z'));
    expect(today()).toEqual({ y: 2026, m: 9, d: 1, ymd: '2026-09-01', ym: '2026-09' });
  });

  it('stays on the same day one second before KST midnight', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-31T14:59:59Z'));
    expect(today().ymd).toBe('2026-08-31');
  });

  it('rolls over the year at KST midnight on new year', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-31T15:00:00Z'));
    expect(today()).toMatchObject({ y: 2027, m: 1, d: 1, ym: '2027-01' });
  });

  it('reports leap day', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2028-02-29T03:00:00Z'));
    expect(today().ymd).toBe('2028-02-29');
  });
});

describe('ymOf / parseYm', () => {
  it('pads the month to two digits', () => {
    expect(ymOf(2026, 8)).toBe('2026-08');
  });

  it('parses year and month as numbers', () => {
    expect(parseYm('2026-11')).toEqual({ y: 2026, m: 11 });
  });
});

describe('isYm', () => {
  it.each(['2026-01', '2026-12', '1999-09'])('accepts %s', (v) => {
    expect(isYm(v)).toBe(true);
  });

  it.each(['2026-13', '2026-00', '2026-8', '2026-08-01', '26-08', '', 'abcd-ef'])(
    'rejects %s',
    (v) => {
      expect(isYm(v)).toBe(false);
    },
  );

  it('rejects null and undefined', () => {
    expect(isYm(null)).toBe(false);
    expect(isYm(undefined)).toBe(false);
  });
});

describe('daysInMonth', () => {
  it.each([
    ['2024-02', 29],
    ['2026-02', 28],
    ['2000-02', 29],
    ['1900-02', 28],
    ['2026-04', 30],
    ['2026-12', 31],
  ])('%s has %i days', (ym, n) => {
    expect(daysInMonth(ym)).toBe(n);
  });
});

describe('firstDow / dowOf', () => {
  it('returns 0 for a month that starts on Sunday', () => {
    expect(firstDow('2026-11')).toBe(0);
    expect(firstDow('2026-02')).toBe(0);
  });

  it('returns 2 for a month that starts on Tuesday', () => {
    expect(firstDow('2026-09')).toBe(2);
  });

  it('names the weekday in Korean', () => {
    expect(dowOf('2026-09', 6)).toBe('일');
    expect(dowOf('2026-11', 28)).toBe('토');
  });
});

describe('monthRange', () => {
  it('ends on the 28th in a common February', () => {
    expect(monthRange('2026-02')).toEqual(['2026-02-01', '2026-02-28']);
  });

  it('ends on the 29th in a leap February', () => {
    expect(monthRange('2024-02')).toEqual(['2024-02-01', '2024-02-29']);
  });

  it('ends on the 31st in December', () => {
    expect(monthRange('2026-12')).toEqual(['2026-12-01', '2026-12-31']);
  });
});

describe('shiftYm', () => {
  it.each([
    ['2026-01', -1, '2025-12'],
    ['2026-12', 1, '2027-01'],
    ['2026-08', -14, '2025-06'],
    ['2026-08', 24, '2028-08'],
    ['2026-08', 0, '2026-08'],
  ])('%s shifted by %i is %s', (ym, d, want) => {
    expect(shiftYm(ym, d)).toBe(want);
  });
});

describe('monthsBetween', () => {
  it('counts both ends', () => {
    expect(monthsBetween('2026-06', '2026-08')).toBe(3);
  });

  it('is 1 for the same month', () => {
    expect(monthsBetween('2026-08', '2026-08')).toBe(1);
  });

  it('crosses a year boundary', () => {
    expect(monthsBetween('2025-11', '2026-02')).toBe(4);
  });
});

describe('payDayOf', () => {
  it('maps 32 to the last day of a common February', () => {
    expect(payDayOf('2026-02', 32)).toBe(28);
  });

  it('maps 32 to the last day of a leap February', () => {
    expect(payDayOf('2024-02', 32)).toBe(29);
  });

  it('clamps the 30th to the end of February', () => {
    expect(payDayOf('2026-02', 30)).toBe(28);
  });

  it('clamps the 31st to the 30th in April', () => {
    expect(payDayOf('2026-04', 31)).toBe(30);
  });

  it('keeps an ordinary day as is', () => {
    expect(payDayOf('2026-08', 15)).toBe(15);
  });
});

describe('dayOf', () => {
  it('extracts the day of month from a DATE string', () => {
    expect(dayOf('2026-08-07')).toBe(7);
  });
});

describe('pickYm (shared month)', () => {
  it('uses the cookie name wm', () => {
    expect(MONTH_COOKIE).toBe('wm');
  });

  it('prefers the URL parameter over the cookie', () => {
    expect(pickYm('2026-07', '2026-05')).toBe('2026-07');
  });

  it('falls back to the cookie when the parameter is missing', () => {
    expect(pickYm(undefined, '2026-05')).toBe('2026-05');
  });

  it('ignores a malformed parameter and uses the cookie', () => {
    expect(pickYm('2026-13', '2026-05')).toBe('2026-05');
  });

  it('falls back to this month in KST when both are invalid', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T16:00:00Z'));
    expect(pickYm('nope', undefined)).toBe('2026-12');
  });
});
