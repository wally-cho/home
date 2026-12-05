import { describe, expect, it } from 'vitest';
import { dailyKey, dueSlot, kstOf } from '@/lib/notify/due';
import { DAYS_EVERY, DAYS_WEEKDAYS, NOTIFY_KINDS, NOTIFY_TIMES, kindByKey, topicOf } from '@/lib/notify/kinds';
import { vapid } from '@/lib/notify/push';
import { AREAS } from '@/lib/areas';

/** 시각형 알림의 시각 계산과 종류 표. 시계는 UTC Date로 넣는다(KST = UTC + 9) */

const at = (kst: string) => new Date(`${kst}+09:00`);

describe('kstOf', () => {
  it('turns a UTC instant into the KST date, weekday and minute', () => {
    expect(kstOf(new Date('2026-11-27T15:30:00Z'))).toEqual({ ymd: '2026-11-28', dow: 6, min: 30 });
  });
});

describe('dueSlot', () => {
  const morning = { atMin: 8 * 60, days: DAYS_EVERY };

  it('is due from the scheduled minute until 30 minutes after, then not', () => {
    expect(dueSlot(morning, at('2026-11-27T07:59:59'))).toBeNull();
    expect(dueSlot(morning, at('2026-11-27T08:00:00'))).toBe('2026-11-27');
    expect(dueSlot(morning, at('2026-11-27T08:29:59'))).toBe('2026-11-27');
    expect(dueSlot(morning, at('2026-11-27T08:30:00'))).toBeNull();
  });

  it('skips weekend days for weekdays-only (Fri yes, Sat and Sun no, Mon yes)', () => {
    const weekdays = { atMin: 8 * 60, days: DAYS_WEEKDAYS };
    expect(dueSlot(weekdays, at('2026-11-27T08:05:00'))).toBe('2026-11-27'); // 금
    expect(dueSlot(weekdays, at('2026-11-28T08:05:00'))).toBeNull(); // 토
    expect(dueSlot(weekdays, at('2026-11-29T08:05:00'))).toBeNull(); // 일
    expect(dueSlot(weekdays, at('2026-11-30T08:05:00'))).toBe('2026-11-30'); // 월
  });

  it('carries a late-night slot past midnight and keys it to the day it was scheduled', () => {
    const late = { atMin: 23 * 60 + 50, days: 1 << 5 }; // 금요일만
    expect(dueSlot(late, at('2026-11-27T23:55:00'))).toBe('2026-11-27');
    expect(dueSlot(late, at('2026-11-28T00:10:00'))).toBe('2026-11-27'); // 토 00:10이지만 금요일 칸
    expect(dueSlot(late, at('2026-11-28T00:20:00'))).toBeNull();
  });

  it('works regardless of the container time zone (UTC date differs from KST)', () => {
    // KST 08:10 = UTC 전날 23:10
    expect(dueSlot(morning, new Date('2026-11-26T23:10:00Z'))).toBe('2026-11-27');
  });

  it('builds one key per person, kind and day', () => {
    expect(dailyKey('reading.digest', '111', '2026-11-27')).toBe('reading.digest:111:2026-11-27');
  });
});

describe('notify kinds', () => {
  it('has unique keys on real areas, sane defaults and a valid push topic', () => {
    const keys = NOTIFY_KINDS.map((k) => k.key);
    expect(new Set(keys).size).toBe(keys.length);
    const areas = new Set(AREAS.map((a) => a.slug));
    for (const k of NOTIFY_KINDS) {
      expect(areas.has(k.area)).toBe(true);
      expect(k.url.startsWith('/') && !k.url.startsWith('//')).toBe(true);
      expect(topicOf(k.key)).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
      if (k.type === 'daily') {
        expect(k.defaultAt).toBeGreaterThanOrEqual(0);
        expect(k.defaultAt).toBeLessThan(1440);
        expect(k.defaultDays).toBeGreaterThan(0);
        expect(k.defaultDays).toBeLessThanOrEqual(127);
      }
    }
  });

  it('starts the reading digest off; turning it on means the morning commute, every day', () => {
    expect(kindByKey('reading.digest')).toMatchObject({
      label: '기사 볼 시간',
      type: 'daily',
      area: 'reading',
      defaultOn: false,
      defaultAt: 480,
      defaultDays: DAYS_EVERY,
      url: '/reading',
    });
    expect(NOTIFY_TIMES.map((t) => [t.label, t.min])).toEqual([
      ['출근길', 480],
      ['점심', 750],
      ['퇴근길', 1110],
      ['자기 전', 1320],
    ]);
  });

  it('starts the wallet entry notice off as an event that opens the log', () => {
    expect(kindByKey('wallet.entry')).toMatchObject({
      label: '생활비 기록',
      type: 'event',
      area: 'wallet',
      defaultOn: false,
      url: '/wallet/log',
    });
  });
});

describe('vapid', () => {
  it('needs all three values and a subject without angle brackets', () => {
    const env = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'https://home.example.test' };
    expect(vapid(env)).toEqual({ publicKey: 'pub', privateKey: 'priv', subject: 'https://home.example.test' });
    expect(vapid({ ...env, VAPID_SUBJECT: 'mailto:a@example.test' })?.subject).toBe('mailto:a@example.test');
    expect(vapid({ ...env, VAPID_SUBJECT: '<mailto:a@example.test>' })).toBeNull();
    expect(vapid({ ...env, VAPID_PRIVATE_KEY: '' })).toBeNull();
    expect(vapid({})).toBeNull();
  });
});
