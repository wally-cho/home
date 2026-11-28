import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CAL_COLORS,
  SYNC_AFTER_MS,
  byDayOf,
  needsSync,
  yearWindow,
  type EventRow,
  type SourceRow,
} from '@/lib/calendar';

afterEach(() => {
  vi.useRealTimers();
});

function evt(over: Partial<EventRow>): EventRow {
  return {
    id: 1,
    source_id: 1,
    owner: '규민',
    color: CAL_COLORS[0],
    title: 't',
    starts_on: '2026-09-01',
    ends_on: '2026-09-01',
    starts_at: null,
    ends_at: null,
    location: null,
    ...over,
  };
}

function src(over: Partial<SourceRow>): SourceRow {
  return {
    id: 1,
    owner: '규민',
    provider: 'google',
    account: 'a@example.com',
    color: CAL_COLORS[0],
    synced_at: null,
    synced_year: null,
    sync_error: null,
    connected: 1,
    status: 'ok',
    ...over,
  };
}

describe('CAL_COLORS', () => {
  it('does not reuse the control green or the expense red', () => {
    for (const c of CAL_COLORS) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(CAL_COLORS).size).toBe(CAL_COLORS.length);
  });
});

describe('byDayOf (events per day of month)', () => {
  it('puts a one-day event on its day', () => {
    const m = byDayOf([evt({ id: 7, starts_on: '2026-09-06', ends_on: '2026-09-06' })], '2026-09');
    expect([...m.keys()]).toEqual([6]);
  });

  it('puts a multi-day trip on every day it spans', () => {
    const m = byDayOf([evt({ starts_on: '2026-09-06', ends_on: '2026-09-08' })], '2026-09');
    expect([...m.keys()]).toEqual([6, 7, 8]);
  });

  it('clips an event that started last month to the first of this month', () => {
    const m = byDayOf([evt({ starts_on: '2026-08-30', ends_on: '2026-09-02' })], '2026-09');
    expect([...m.keys()]).toEqual([1, 2]);
  });

  it('clips an event that ends next month to the last of this month', () => {
    const m = byDayOf([evt({ starts_on: '2026-09-29', ends_on: '2026-10-03' })], '2026-09');
    expect([...m.keys()]).toEqual([29, 30]);
  });

  it('collects several events on the same day in order', () => {
    const a = evt({ id: 1, starts_on: '2026-09-06', ends_on: '2026-09-06' });
    const b = evt({ id: 2, starts_on: '2026-09-05', ends_on: '2026-09-06' });
    expect(
      byDayOf([a, b], '2026-09')
        .get(6)
        ?.map((e) => e.id),
    ).toEqual([1, 2]);
  });
});

describe('yearWindow', () => {
  it('covers the viewed year and the next one', () => {
    expect(yearWindow('2026-12')).toEqual({ year: '2026', fromYm: '2026-01', toYm: '2027-12' });
  });
});

describe('needsSync', () => {
  const NOW = new Date('2026-09-10T12:00:00Z');

  function at(msAgo: number): string {
    // synced_at은 UTC DATETIME 문자열로 다룬다('YYYY-MM-DD HH:MM:SS')
    return new Date(NOW.getTime() - msAgo).toISOString().slice(0, 19).replace('T', ' ');
  }

  it('is false when no source is connected', () => {
    expect(needsSync([src({ connected: 0 })], '2026')).toBe(false);
  });

  it('is true for a connected source that never synced', () => {
    expect(needsSync([src({ synced_at: null, synced_year: null })], '2026')).toBe(true);
  });

  it('is false within 24 hours inside the synced years', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    expect(
      needsSync([src({ synced_at: at(SYNC_AFTER_MS - 60_000), synced_year: '2026' })], '2026'),
    ).toBe(false);
  });

  it('is true after 24 hours', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    expect(
      needsSync([src({ synced_at: at(SYNC_AFTER_MS + 60_000), synced_year: '2026' })], '2026'),
    ).toBe(true);
  });

  it('treats the year after the synced year as covered', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    expect(needsSync([src({ synced_at: at(1000), synced_year: '2026' })], '2027')).toBe(false);
  });

  it('is true when viewing a year outside the two synced years, even right after a sync', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    expect(needsSync([src({ synced_at: at(1000), synced_year: '2026' })], '2028')).toBe(true);
    expect(needsSync([src({ synced_at: at(1000), synced_year: '2026' })], '2025')).toBe(true);
  });

  it('is true if any one of several sources is stale', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const fresh = src({ id: 1, synced_at: at(1000), synced_year: '2026' });
    const stale = src({ id: 2, synced_at: null, synced_year: null });
    expect(needsSync([fresh, stale], '2026')).toBe(true);
  });
});
