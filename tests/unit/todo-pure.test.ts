import { describe, expect, it } from 'vitest';
import { allowedIds } from '@/lib/members';
import { nextPersonHue, PERSON_COLORS } from '@/lib/people';
import { InputError, parseTodoInput } from '@/lib/validate';

describe('todo input', () => {
  it('defaults to together with just a title', () => {
    expect(parseTodoInput({ title: '  세탁소  ' }, ['111'])).toEqual({
      title: '세탁소',
      memo: null,
      assignee: null,
    });
  });

  it('refuses a blank title, an unknown assignee and a long title or memo', () => {
    const bad = [
      { title: '   ' },
      { title: 'a', assignee: '999' },
      { title: 'x'.repeat(61) },
      { title: 'a', memo: 'm'.repeat(201) },
    ];
    for (const b of bad)
      expect(() => parseTodoInput(b, ['111']), JSON.stringify(b)).toThrow(InputError);
  });

  it('keeps an allowed assignee', () => {
    expect(parseTodoInput({ title: '관리비', assignee: '111' }, ['111', '222'])).toMatchObject({
      assignee: '111',
    });
  });

  it('ignores a due date or repeat an old screen still sends', () => {
    const old = { title: '관리비', dueOn: '2026-02-30', repeatRule: 'weekly:9' };
    expect(parseTodoInput(old, ['111'])).toEqual({ title: '관리비', memo: null, assignee: null });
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
