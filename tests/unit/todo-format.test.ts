import { describe, expect, it } from 'vitest';
import {
  PERSON_COLORS,
  addDays,
  daysBetween,
  doneByLabel,
  doneDayLabel,
  dueLabel,
  kstOfUtc,
  monthDay,
  mondayOf,
  personColor,
  personLabel,
  repeatLabel,
  rulesFor,
  sharedColor,
  shortDate,
  weekendOf,
  whoFromParam,
  whoToParam,
} from '@/components/todo/format';

const members = [
  { kakao_id: 'a', name: '가람', hue: 0 },
  { kakao_id: 'b', name: '나래', hue: 1 },
  { kakao_id: 'c', name: '민', hue: 7 },
];

describe('people', () => {
  it('names people from the viewer: 나, the member name, or 같이', () => {
    expect(personLabel('a', 'a', members)).toBe('나');
    expect(personLabel('b', 'a', members)).toBe('나래');
    expect(personLabel(null, 'a', members)).toBe('같이');
    expect(personLabel('zz', 'a', members)).toBe('구성원');
  });

  it('picks 이/가 for who finished it', () => {
    expect(doneByLabel('a', 'a', members)).toBe('내가 끝냄');
    expect(doneByLabel('b', 'a', members)).toBe('나래가 끝냄');
    expect(doneByLabel('c', 'a', members)).toBe('민이 끝냄');
    expect(doneByLabel(null, 'a', members)).toBe('누군가가 끝냄');
  });

  it('maps hues onto the person palette, wrapping and defaulting', () => {
    expect(personColor(1)).toBe(PERSON_COLORS[1]);
    expect(personColor(7)).toBe(PERSON_COLORS[1]);
    expect(personColor(undefined)).toBe(PERSON_COLORS[0]);
    expect(personColor(-1)).toBe(PERSON_COLORS[5]);
  });
});

describe('dates', () => {
  // 2026-11-28은 토요일이다
  it('adds days across month ends and counts days between', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(daysBetween('2026-11-26', '2026-11-28')).toBe(2);
  });

  it('writes short dates and Mondays', () => {
    expect(shortDate('2026-12-20')).toBe('12/20 (일)');
    expect(mondayOf('2026-11-28')).toBe('2026-11-23');
    expect(mondayOf('2026-11-23')).toBe('2026-11-23');
    expect(mondayOf('2026-11-29')).toBe('2026-11-23');
  });

  it('takes this Saturday as the weekend, or today on a weekend', () => {
    expect(weekendOf('2026-11-25')).toBe('2026-11-28');
    expect(weekendOf('2026-11-28')).toBe('2026-11-28');
    expect(weekendOf('2026-11-29')).toBe('2026-11-29');
  });

  it('labels due dates by group', () => {
    const t = '2026-11-28';
    expect(dueLabel(null, t)).toBeNull();
    expect(dueLabel('2026-11-26', t)).toEqual({ text: '2일 지남', overdue: true });
    expect(dueLabel(t, t)).toBeNull();
    // 내일은 시트의 칩과 같은 이름
    expect(dueLabel('2026-11-29', t)).toEqual({ text: '내일', overdue: false });
    expect(dueLabel('2026-12-01', t)).toEqual({ text: '화요일', overdue: false });
    expect(dueLabel('2026-12-20', t)).toEqual({ text: '12/20 (일)', overdue: false });
  });

  it('turns UTC done times into KST day and time', () => {
    expect(kstOfUtc('2026-11-28 00:12:00')).toEqual({ ymd: '2026-11-28', hm: '09:12' });
    expect(kstOfUtc('2026-11-27 15:30:00')).toEqual({ ymd: '2026-11-28', hm: '00:30' });
  });

  it('heads done days as 오늘 · 어제 · date', () => {
    expect(doneDayLabel('2026-11-28', '2026-11-28')).toBe('오늘');
    expect(doneDayLabel('2026-11-27', '2026-11-28')).toBe('어제');
    expect(doneDayLabel('2026-11-24', '2026-11-28')).toBe('11월 24일 (화)');
  });
});

describe('repeat', () => {
  it('labels the three rules only', () => {
    expect(repeatLabel(null)).toBeNull();
    expect(repeatLabel('daily')).toBe('매일');
    expect(repeatLabel('weekly:4')).toBe('매주 목');
    expect(repeatLabel('monthly:15')).toBe('매달 15일');
    expect(repeatLabel('monthly:32')).toBe('매달 말일');
    expect(repeatLabel('yearly:1')).toBeNull();
  });

  it('takes the weekday and day from the due date, last day as 32', () => {
    expect(rulesFor('2026-11-26')).toEqual({ weekly: 'weekly:4', monthly: 'monthly:26' });
    expect(rulesFor('2026-11-30')).toEqual({ weekly: 'weekly:1', monthly: 'monthly:32' });
    expect(rulesFor('2026-02-28')).toEqual({ weekly: 'weekly:6', monthly: 'monthly:32' });
  });
});

describe('who aliases and shared dot', () => {
  const ms = [
    { kakao_id: '111', name: '가람', hue: 0 },
    { kakao_id: '222', name: '나래', hue: 1 },
  ];
  it('puts aliases in the address, never a Kakao ID', () => {
    expect(whoToParam(null, '111', ms)).toBeNull();
    expect(whoToParam('me', '111', ms)).toBe('me');
    expect(whoToParam('both', '111', ms)).toBe('together');
    expect(whoToParam('222', '111', ms)).toBe('partner');
    expect(whoToParam('999', '111', ms)).toBeNull();
  });
  it('reads aliases back and drops anything else', () => {
    expect(whoFromParam('me', '111', ms)).toBe('me');
    expect(whoFromParam('together', '111', ms)).toBe('both');
    expect(whoFromParam('partner', '111', ms)).toBe('222');
    expect(whoFromParam('partner', '111', [ms[0]])).toBeNull();
    expect(whoFromParam('222', '111', ms)).toBeNull();
    expect(whoFromParam(undefined, '111', ms)).toBeNull();
  });
  it('splits the shared dot by the two colors and writes month/day', () => {
    expect(sharedColor(ms)).toBe(
      `linear-gradient(90deg, ${personColor(0)} 50%, ${personColor(1)} 50%)`,
    );
    expect(sharedColor([])).toBe(sharedColor(ms));
    expect(monthDay('2026-11-08')).toBe('11/8');
  });
});
