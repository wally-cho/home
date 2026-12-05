import { describe, expect, it } from 'vitest';
import { CALENDAR_SYNC_HOURS, calendarSlot, scheduleNotice } from '@/lib/calendar';
import { kindByKey } from '@/lib/notify/kinds';

/** 새 일정 알림의 문구와 틱의 정시 칸(lib/calendar.ts). DB 없이 본다 */

const ev = (title: string, starts_on: string, starts_at: string | null = null, owner = '나래') => ({
  owner,
  title,
  starts_on,
  starts_at,
});

describe('scheduleNotice', () => {
  it('says nothing for no events', () => {
    expect(scheduleNotice([])).toBeNull();
  });

  it('puts one event as date, weekday, time and title, and opens that month', () => {
    expect(scheduleNotice([ev('병원', '2026-12-20', '14:00:00')])).toEqual({
      title: '나래 새 일정',
      body: '12/20 (일) 14:00 병원',
      url: '/schedule?m=2026-12',
    });
  });

  it('picks the nearest one (all-day before timed on the same day) and counts the rest', () => {
    const n = scheduleNotice([
      ev('여행', '2027-01-03'),
      ev('회식', '2026-12-19', '19:00:00'),
      ev('김장', '2026-12-19'),
      ev('치과', '2026-12-21', '10:30:00'),
    ]);
    expect(n).toEqual({ title: '나래 새 일정', body: '12/19 (토) 종일 김장 외 3건', url: '/schedule?m=2026-12' });
  });
});

describe('calendarSlot', () => {
  it('syncs every hour on the hour (KST) for now', () => {
    expect([...CALENDAR_SYNC_HOURS]).toEqual(Array.from({ length: 24 }, (_, h) => h));
  });

  it('names the KST hour, its start and the KST year - a late tick in the same hour gets the same slot', () => {
    // 2026-12-31 23:00 KST = 14:00Z
    const onTime = calendarSlot(new Date('2026-12-31T14:00:05Z'));
    const late = calendarSlot(new Date('2026-12-31T14:37:00Z'));
    expect(onTime).toEqual({ key: '2026-12-31T23', startMs: Date.parse('2026-12-31T14:00:00Z'), year: '2026' });
    expect(late).toEqual(onTime);
    // 자정을 넘으면 KST 새해다
    expect(calendarSlot(new Date('2026-12-31T15:00:00Z'))).toMatchObject({ key: '2027-01-01T00', year: '2027' });
  });
});

describe('schedule.new kind', () => {
  it('starts off as an event under the schedule area', () => {
    expect(kindByKey('schedule.new')).toMatchObject({
      area: 'schedule',
      label: '새 일정',
      type: 'event',
      defaultOn: false,
      url: '/schedule',
    });
  });
});
