import { describe, expect, it } from 'vitest';
import { expandInWindow, parseEvents, type CalDavEvent } from '@/lib/caldav';

/** VEVENT 본문 줄들을 VCALENDAR 하나로 감싼다. 줄바꿈은 CRLF(RFC 5545) */
function ics(...events: string[][]): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//test//EN',
    ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']),
    'END:VCALENDAR',
  ].join('\r\n');
}

describe('parseEvents', () => {
  it('reads a timed event in Asia/Seoul as local time', () => {
    const [e] = parseEvents(
      ics([
        'UID:a1',
        'SUMMARY:치과',
        'DTSTART;TZID=Asia/Seoul:20260906T140000',
        'DTEND;TZID=Asia/Seoul:20260906T153000',
        'LOCATION:강남',
      ]),
    );
    expect(e).toMatchObject({
      uid: 'a1',
      title: '치과',
      starts_on: '2026-09-06',
      ends_on: '2026-09-06',
      starts_at: '14:00:00',
      ends_at: '15:30:00',
      location: '강남',
      rrule: null,
      exdates: [],
      recurrenceId: null,
    });
  });

  it('moves a UTC time to KST, crossing midnight into the next day', () => {
    // 23:00Z = 다음 날 08:00 KST
    const [e] = parseEvents(ics(['UID:z', 'DTSTART:20260906T230000Z', 'DTEND:20260907T000000Z']));
    expect(e).toMatchObject({
      starts_on: '2026-09-07',
      starts_at: '08:00:00',
      ends_on: '2026-09-07',
      ends_at: '09:00:00',
    });
  });

  it('fills in seconds when the time has none', () => {
    const [e] = parseEvents(ics(['UID:s', 'DTSTART;TZID=Asia/Seoul:20260906T1400']));
    expect(e.starts_at).toBe('14:00:00');
  });

  it('subtracts a day from the exclusive DTEND of an all-day event', () => {
    const [e] = parseEvents(
      ics(['UID:d', 'DTSTART;VALUE=DATE:20260906', 'DTEND;VALUE=DATE:20260907']),
    );
    expect(e).toMatchObject({
      starts_on: '2026-09-06',
      ends_on: '2026-09-06',
      starts_at: null,
      ends_at: null,
    });
  });

  it('keeps a multi-day all-day event ending on its last day', () => {
    const [e] = parseEvents(
      ics(['UID:trip', 'DTSTART;VALUE=DATE:20260906', 'DTEND;VALUE=DATE:20260909']),
    );
    expect(e.ends_on).toBe('2026-09-08');
  });

  it('treats a date without a time part as all-day even without VALUE=DATE', () => {
    const [e] = parseEvents(ics(['UID:d2', 'DTSTART:20260906', 'DTEND:20260907']));
    expect(e).toMatchObject({ starts_at: null, ends_on: '2026-09-06' });
  });

  it('uses the start date as end date when DTEND is missing', () => {
    const [e] = parseEvents(ics(['UID:n', 'DTSTART;VALUE=DATE:20260906']));
    expect(e.ends_on).toBe('2026-09-06');
  });

  it('unfolds lines folded with a leading space or tab', () => {
    const [e] = parseEvents(
      ics(['UID:f', 'SUMMARY:아주 긴 제', ' 목입니다', '\t끝', 'DTSTART;VALUE=DATE:20260906']),
    );
    expect(e.title).toBe('아주 긴 제목입니다끝');
  });

  it('accepts LF-only line endings', () => {
    const body = ics(['UID:lf', 'SUMMARY:x', 'DTSTART;VALUE=DATE:20260906']).replace(/\r\n/g, '\n');
    expect(parseEvents(body)).toHaveLength(1);
  });

  it('unescapes commas, semicolons, backslashes and newlines', () => {
    const [e] = parseEvents(
      ics(['UID:esc', 'SUMMARY:a\\, b\\; c\\\\d\\ne', 'DTSTART;VALUE=DATE:20260906']),
    );
    expect(e.title).toBe('a, b; c\\d e');
  });

  it('uses a placeholder title when SUMMARY is missing', () => {
    const [e] = parseEvents(ics(['UID:t', 'DTSTART;VALUE=DATE:20260906']));
    expect(e.title).toBe('제목 없음');
  });

  it('truncates title and location to 120 characters', () => {
    const long = 'x'.repeat(200);
    const [e] = parseEvents(
      ics(['UID:l', `SUMMARY:${long}`, `LOCATION:${long}`, 'DTSTART;VALUE=DATE:20260906']),
    );
    expect(e.title).toHaveLength(120);
    expect(e.location).toHaveLength(120);
  });

  it('drops cancelled events', () => {
    expect(parseEvents(ics(['UID:c', 'STATUS:CANCELLED', 'DTSTART;VALUE=DATE:20260906']))).toEqual(
      [],
    );
  });

  it('drops an event without UID or without DTSTART', () => {
    expect(parseEvents(ics(['SUMMARY:no uid', 'DTSTART;VALUE=DATE:20260906']))).toEqual([]);
    expect(parseEvents(ics(['UID:no-start', 'SUMMARY:x']))).toEqual([]);
  });

  it('reads several VEVENTs packed into one VCALENDAR', () => {
    const out = parseEvents(
      ics(
        ['UID:1', 'SUMMARY:하나', 'DTSTART;VALUE=DATE:20260906'],
        ['UID:2', 'SUMMARY:둘', 'DTSTART;VALUE=DATE:20260907'],
        ['UID:3', 'SUMMARY:셋', 'DTSTART;VALUE=DATE:19640101'],
      ),
    );
    expect(out.map((e) => e.uid)).toEqual(['1', '2', '3']);
  });

  it('ignores properties outside VEVENT such as VTIMEZONE', () => {
    const body = [
      'BEGIN:VCALENDAR',
      'BEGIN:VTIMEZONE',
      'TZID:Asia/Seoul',
      'DTSTART:19700101T000000',
      'END:VTIMEZONE',
      'BEGIN:VEVENT',
      'UID:only',
      'DTSTART;VALUE=DATE:20260906',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    expect(parseEvents(body).map((e) => e.uid)).toEqual(['only']);
  });

  it('keeps RRULE uppercased, collects comma-separated EXDATEs and reads RECURRENCE-ID', () => {
    const [master, fixed] = parseEvents(
      ics(
        [
          'UID:r',
          'DTSTART;TZID=Asia/Seoul:20260901T090000',
          'RRULE:freq=weekly;count=4',
          'EXDATE;TZID=Asia/Seoul:20260908T090000,20260915T090000',
          'EXDATE;TZID=Asia/Seoul:20260922T090000',
        ],
        [
          'UID:r',
          'RECURRENCE-ID;TZID=Asia/Seoul:20260915T090000',
          'DTSTART;TZID=Asia/Seoul:20260916T090000',
        ],
      ),
    );
    expect(master.rrule).toBe('FREQ=WEEKLY;COUNT=4');
    expect(master.exdates).toEqual(['2026-09-08', '2026-09-15', '2026-09-22']);
    expect(fixed.recurrenceId).toBe('2026-09-15');
  });

  it('skips lines without a colon', () => {
    expect(parseEvents(ics(['UID:x', 'GARBAGE LINE', 'DTSTART;VALUE=DATE:20260906']))).toHaveLength(
      1,
    );
  });

  // RFC 5545는 속성 순서를 정하지 않는다. DTEND가 DTSTART보다 먼저 와도 종일 일정의
  // 끝 날짜에서 하루를 빼야 한다 - 안 그러면 격자에서 하루가 더 칠해진다
  it('subtracts the exclusive end day even when DTEND comes before DTSTART', () => {
    const [e] = parseEvents(
      ics(['UID:o', 'DTEND;VALUE=DATE:20260907', 'DTSTART;VALUE=DATE:20260906']),
    );
    expect(e.ends_on).toBe('2026-09-06');
  });
});

function ev(over: Partial<CalDavEvent>): CalDavEvent {
  return {
    uid: 'u',
    title: 't',
    starts_on: '2026-01-01',
    ends_on: '2026-01-01',
    starts_at: null,
    ends_at: null,
    location: null,
    rrule: null,
    exdates: [],
    recurrenceId: null,
    ...over,
  };
}

const days = (r: { events: CalDavEvent[] }) => r.events.map((e) => e.starts_on);

describe('expandInWindow', () => {
  const FROM = '2026-01-01';
  const TO = '2027-12-31';

  it('drops a one-off event that lies outside the window', () => {
    const r = expandInWindow(
      [ev({ uid: 'old', starts_on: '1964-05-01', ends_on: '1964-05-01' })],
      FROM,
      TO,
    );
    expect(r).toEqual({ events: [], unexpanded: 0 });
  });

  it('keeps a one-off event that only overlaps the window start', () => {
    const r = expandInWindow([ev({ starts_on: '2025-12-30', ends_on: '2026-01-02' })], FROM, TO);
    expect(r.events).toHaveLength(1);
  });

  it('expands a yearly birthday from years ago into each year of the window', () => {
    const r = expandInWindow(
      [ev({ uid: 'bday', starts_on: '2016-03-15', ends_on: '2016-03-15', rrule: 'FREQ=YEARLY' })],
      FROM,
      TO,
    );
    expect(days(r)).toEqual(['2026-03-15', '2027-03-15']);
    expect(r.unexpanded).toBe(0);
  });

  it('keeps the span of a multi-day recurring event', () => {
    const r = expandInWindow(
      [ev({ starts_on: '2025-05-01', ends_on: '2025-05-03', rrule: 'FREQ=YEARLY' })],
      '2026-01-01',
      '2026-12-31',
    );
    expect(r.events.map((e) => [e.starts_on, e.ends_on])).toEqual([['2026-05-01', '2026-05-03']]);
  });

  it('skips EXDATE occurrences', () => {
    // 2026-09-01은 화요일. 매주 4회 = 1, 8, 15, 22일
    const r = expandInWindow(
      [
        ev({
          starts_on: '2026-09-01',
          ends_on: '2026-09-01',
          rrule: 'FREQ=WEEKLY;COUNT=4',
          exdates: ['2026-09-08'],
        }),
      ],
      FROM,
      TO,
    );
    expect(days(r)).toEqual(['2026-09-01', '2026-09-15', '2026-09-22']);
  });

  it('replaces an occurrence with its RECURRENCE-ID override exactly once', () => {
    const master = ev({
      uid: 'w',
      title: '스터디',
      starts_on: '2026-09-01',
      ends_on: '2026-09-01',
      rrule: 'FREQ=WEEKLY;COUNT=3',
    });
    const moved = ev({
      uid: 'w',
      title: '스터디(옮김)',
      starts_on: '2026-09-09',
      ends_on: '2026-09-09',
      recurrenceId: '2026-09-08',
    });
    const r = expandInWindow([moved, master], FROM, TO);
    expect(r.events.map((e) => [e.starts_on, e.title])).toEqual([
      ['2026-09-01', '스터디'],
      ['2026-09-09', '스터디(옮김)'],
      ['2026-09-15', '스터디'],
    ]);
  });

  it('counts COUNT occurrences from the original start even before the window', () => {
    // 8/25(화)부터 3회 = 8/25, 9/1, 9/8. 창은 9월부터
    const r = expandInWindow(
      [ev({ starts_on: '2026-08-25', ends_on: '2026-08-25', rrule: 'FREQ=WEEKLY;COUNT=3' })],
      '2026-09-01',
      '2026-12-31',
    );
    expect(days(r)).toEqual(['2026-09-01', '2026-09-08']);
  });

  it('stops at UNTIL and honours INTERVAL for daily rules', () => {
    const r = expandInWindow(
      [
        ev({
          starts_on: '2026-09-01',
          ends_on: '2026-09-01',
          rrule: 'FREQ=DAILY;INTERVAL=2;UNTIL=20260907T000000Z',
        }),
      ],
      FROM,
      TO,
    );
    expect(days(r)).toEqual(['2026-09-01', '2026-09-03', '2026-09-05', '2026-09-07']);
  });

  it('expands the second Tuesday of each month (BYDAY=2TU)', () => {
    // 9/1이 화요일 -> 둘째 화요일 9/8. 10/1은 목요일 -> 10/13
    const r = expandInWindow(
      [ev({ starts_on: '2026-09-08', ends_on: '2026-09-08', rrule: 'FREQ=MONTHLY;BYDAY=2TU' })],
      '2026-09-01',
      '2026-10-31',
    );
    expect(days(r)).toEqual(['2026-09-08', '2026-10-13']);
  });

  it('expands the last Friday of each month (BYDAY=-1FR)', () => {
    // 9/30은 수요일 -> 마지막 금요일 9/25. 10/31은 토요일 -> 10/30
    const r = expandInWindow(
      [ev({ starts_on: '2026-09-25', ends_on: '2026-09-25', rrule: 'FREQ=MONTHLY;BYDAY=-1FR' })],
      '2026-09-01',
      '2026-10-31',
    );
    expect(days(r)).toEqual(['2026-09-25', '2026-10-30']);
  });

  it('expands the last day of each month (BYMONTHDAY=-1)', () => {
    const r = expandInWindow(
      [ev({ starts_on: '2026-01-31', ends_on: '2026-01-31', rrule: 'FREQ=MONTHLY;BYMONTHDAY=-1' })],
      '2026-01-01',
      '2026-03-31',
    );
    expect(days(r)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });

  it('skips months without the 31st for a plain monthly rule started on the 31st', () => {
    const r = expandInWindow(
      [ev({ starts_on: '2026-01-31', ends_on: '2026-01-31', rrule: 'FREQ=MONTHLY' })],
      '2026-01-01',
      '2026-04-30',
    );
    expect(days(r)).toEqual(['2026-01-31', '2026-03-31']);
  });

  it('restricts a yearly rule with BYMONTH and BYMONTHDAY', () => {
    const r = expandInWindow(
      [
        ev({
          starts_on: '2020-06-10',
          ends_on: '2020-06-10',
          rrule: 'FREQ=YEARLY;BYMONTH=6,12;BYMONTHDAY=10',
        }),
      ],
      '2026-01-01',
      '2026-12-31',
    );
    expect(days(r)).toEqual(['2026-06-10', '2026-12-10']);
  });

  it('expands a weekly rule on several weekdays', () => {
    // 9/1(화)부터 화·목
    const r = expandInWindow(
      [
        ev({
          starts_on: '2026-09-01',
          ends_on: '2026-09-01',
          rrule: 'FREQ=WEEKLY;BYDAY=TU,TH;WKST=MO',
        }),
      ],
      '2026-09-01',
      '2026-09-10',
    );
    expect(days(r)).toEqual(['2026-09-01', '2026-09-03', '2026-09-08', '2026-09-10']);
  });

  it('does not touch a rule with an unknown part such as BYSETPOS and counts it', () => {
    const master = ev({
      starts_on: '2026-02-01',
      ends_on: '2026-02-01',
      rrule: 'FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=-1',
    });
    const r = expandInWindow([master], FROM, TO);
    expect(r.unexpanded).toBe(1);
    expect(r.events).toEqual([master]);
  });

  it('counts an unsupported frequency such as HOURLY as unexpanded', () => {
    const r = expandInWindow(
      [ev({ starts_on: '1990-01-01', ends_on: '1990-01-01', rrule: 'FREQ=HOURLY' })],
      FROM,
      TO,
    );
    expect(r).toEqual({ events: [], unexpanded: 1 });
  });

  it('gives up on a COUNT rule that would need more than the scan cap', () => {
    // 매년 하루, 60번. 1900년부터면 시작부터 2만 일 넘게 세야 한다
    const r = expandInWindow(
      [ev({ starts_on: '1900-01-01', ends_on: '1900-01-01', rrule: 'FREQ=YEARLY;COUNT=200' })],
      FROM,
      TO,
    );
    expect(r.unexpanded).toBe(1);
  });

  // 격주(INTERVAL=2) 규칙의 주는 RFC 5545대로 WKST(기본 월요일)로 시작하는 달력 주로 센다.
  // 9/2(수) 시작 격주 월·수면 9/7(월)은 다음 주라 빠진다
  it('counts INTERVAL weeks by calendar week (WKST), not by seven days from the start', () => {
    const r = expandInWindow(
      [
        ev({
          starts_on: '2026-09-02',
          ends_on: '2026-09-02',
          rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE',
        }),
      ],
      '2026-09-01',
      '2026-09-20',
    );
    expect(days(r)).toEqual(['2026-09-02', '2026-09-14', '2026-09-16']);
  });
});
