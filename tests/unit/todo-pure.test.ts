import { describe, expect, it } from 'vitest';
import { groupTodos, nextDue, type TodoRow } from '@/lib/todo';
import { allowedIds } from '@/lib/members';
import { nextPersonHue, PERSON_COLORS } from '@/lib/people';
import { InputError, isRepeatRule, parseTodoInput } from '@/lib/validate';

describe('nextDue', () => {
  it('daily goes to the next day, across the year end', () => {
    expect(nextDue('daily', '2026-12-31', '2026-12-31')).toBe('2027-01-01');
  });

  it('weekly goes to the next given weekday, never the same day, across the year end', () => {
    // 2026-12-29는 화요일(2)
    expect(nextDue('weekly:2', '2026-12-29', '2026-12-29')).toBe('2027-01-05');
    expect(nextDue('weekly:5', '2026-12-29', '2026-12-29')).toBe('2027-01-01'); // 금
    expect(nextDue('weekly:0', '2026-12-31', '2026-12-31')).toBe('2027-01-03'); // 일
  });

  it('monthly 31 lands on the last day of February and back on the 31st in March', () => {
    expect(nextDue('monthly:31', '2027-01-31', '2027-01-31')).toBe('2027-02-28');
    expect(nextDue('monthly:31', '2027-02-28', '2027-02-28')).toBe('2027-03-31');
    expect(nextDue('monthly:31', '2028-01-31', '2028-01-31')).toBe('2028-02-29');
    expect(nextDue('monthly:30', '2027-01-30', '2027-01-30')).toBe('2027-02-28');
  });

  it('monthly 32 means the last day of each month', () => {
    expect(nextDue('monthly:32', '2027-01-31', '2027-01-31')).toBe('2027-02-28');
    expect(nextDue('monthly:32', '2027-02-28', '2027-02-28')).toBe('2027-03-31');
    expect(nextDue('monthly:32', '2027-04-30', '2027-04-30')).toBe('2027-05-31');
  });

  it('monthly takes this month when its day has not come yet, and rolls the year in December', () => {
    expect(nextDue('monthly:15', '2027-01-10', '2027-01-10')).toBe('2027-01-15');
    expect(nextDue('monthly:15', '2026-12-15', '2026-12-15')).toBe('2027-01-15');
  });

  it('goes strictly after max(due, today): late finishes never leave an overdue next one', () => {
    expect(nextDue('daily', '2026-12-01', '2026-12-04')).toBe('2026-12-05');
    expect(nextDue('weekly:1', '2026-11-02', '2026-11-28')).toBe('2026-11-30'); // 월
    expect(nextDue('weekly:1', null, '2026-11-30')).toBe('2026-12-07');
    expect(nextDue('monthly:1', null, '2026-11-28')).toBe('2026-12-01');
  });

  it('finishing early keeps the rhythm from the due date', () => {
    expect(nextDue('weekly:5', '2026-12-04', '2026-12-01')).toBe('2026-12-11');
  });
});

const row = (id: number, due_on: string | null): TodoRow => ({
  id,
  title: `t${id}`,
  memo: null,
  assignee: null,
  due_on,
  repeat_rule: null,
  done_at: null,
  done_by: null,
  created_by: null,
  next_id: null,
});

describe('groupTodos', () => {
  it('sorts into overdue, today, this week (tomorrow..+6), later and someday', () => {
    const g = groupTodos(
      [
        row(1, '2026-11-20'),
        row(2, '2026-11-28'),
        row(3, '2026-11-29'),
        row(4, '2026-12-04'),
        row(5, '2026-12-05'),
        row(6, null),
      ],
      '2026-11-28',
    );
    expect(
      Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.map((t: TodoRow) => t.id)])),
    ).toEqual({
      overdue: [1],
      today: [2],
      week: [3, 4],
      later: [5],
      someday: [6],
    });
  });

  it('ignores finished rows', () => {
    expect(
      groupTodos([{ ...row(1, '2026-11-28'), done_at: '2026-11-28 01:00:00' }], '2026-11-28').today,
    ).toEqual([]);
  });
});

describe('repeat rules and todo input', () => {
  it.each(['daily', 'weekly:0', 'weekly:6', 'monthly:1', 'monthly:31', 'monthly:32'])(
    'accepts %s',
    (r) => {
      expect(isRepeatRule(r)).toBe(true);
    },
  );

  it.each(['weekly:7', 'monthly:0', 'monthly:33', 'yearly', 'weekly:', 'DAILY', '', null, 3])(
    'rejects %s',
    (r) => {
      expect(isRepeatRule(r)).toBe(false);
    },
  );

  it('defaults to together, no due date, no repeat with just a title', () => {
    expect(parseTodoInput({ title: '  세탁소  ' }, ['111'], '2026-11-28')).toEqual({
      title: '세탁소',
      memo: null,
      assignee: null,
      dueOn: null,
      repeatRule: null,
    });
  });

  it('refuses a blank title, an unknown assignee, a bad date or rule, and a long title', () => {
    const bad = [
      { title: '   ' },
      { title: 'a', assignee: '999' },
      { title: 'a', dueOn: '2026-02-30' },
      { title: 'a', repeatRule: 'weekly:9' },
      { title: 'x'.repeat(61) },
      { title: 'a', memo: 'm'.repeat(201) },
    ];
    for (const b of bad)
      expect(() => parseTodoInput(b, ['111'], '2026-11-28'), JSON.stringify(b)).toThrow(InputError);
  });

  it('keeps an allowed assignee, a real date and a rule', () => {
    expect(
      parseTodoInput(
        { title: '관리비', assignee: '111', dueOn: '2026-12-25', repeatRule: 'monthly:25' },
        ['111', '222'],
        '2026-11-28',
      ),
    ).toMatchObject({ assignee: '111', dueOn: '2026-12-25', repeatRule: 'monthly:25' });
  });
});

describe('repeat without a due date', () => {
  it('fills the due date with today, because a repeat needs a base day', () => {
    expect(
      parseTodoInput({ title: '물 주기', repeatRule: 'daily' }, [], '2026-11-28'),
    ).toMatchObject({
      dueOn: '2026-11-28',
      repeatRule: 'daily',
    });
    expect(parseTodoInput({ title: '물 주기' }, [], '2026-11-28').dueOn).toBeNull();
  });
});

describe('allowedIds', () => {
  it('reads the allow list in order, without blanks, duplicates or the open-to-everyone star', () => {
    expect(allowedIds(' 111, 222 ,,111')).toEqual(['111', '222']);
    expect(allowedIds('*')).toEqual([]);
    expect(allowedIds(undefined)).toEqual([]);
  });
});

describe('person colors', () => {
  it('are six distinct colors and new members take the first unused one', () => {
    expect(new Set(PERSON_COLORS).size).toBe(6);
    expect(nextPersonHue([])).toBe(0);
    expect(nextPersonHue([0])).toBe(1);
    expect(nextPersonHue([1, 0, 3])).toBe(2);
    expect(nextPersonHue([0, 1, 2, 3, 4, 5, 0])).toBe(1);
  });
});
