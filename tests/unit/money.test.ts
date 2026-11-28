import { describe, expect, it } from 'vitest';
import { budgetState, eok, man, man1, manToWon, signedMan, won } from '@/lib/money';

describe('man (원 -> 만원 표시)', () => {
  it('shows two decimals when the amount has them', () => {
    expect(man(714_200)).toBe('71.42');
  });

  it('drops trailing zeros of a round amount', () => {
    expect(man(5_000_000)).toBe('500');
  });

  it('keeps a single meaningful decimal', () => {
    expect(man(155_000)).toBe('15.5');
  });

  it('shows hundred-won precision such as 2.01', () => {
    expect(man(20_100)).toBe('2.01');
  });

  it('rounds below hundred won to two decimals', () => {
    // 1,234,567원 = 123.4567만 -> 123.46
    expect(man(1_234_567)).toBe('123.46');
  });

  it('shows zero as 0', () => {
    expect(man(0)).toBe('0');
  });

  it('keeps the minus sign of a negative balance', () => {
    expect(man(-144_200)).toBe('-14.42');
  });

  it('never shows negative zero for a tiny negative amount', () => {
    expect(man(-49)).toBe('0');
  });
});

describe('manToWon (만원 입력 -> 원)', () => {
  it('converts a decimal string', () => {
    expect(manToWon('71.42')).toBe(714_200);
  });

  it('is not thrown off by floating point error on 2.01', () => {
    expect(manToWon(2.01)).toBe(20_100);
  });

  it('ignores thousands separators', () => {
    expect(manToWon('1,000')).toBe(10_000_000);
  });

  it('accepts a negative value', () => {
    expect(manToWon('-3')).toBe(-30_000);
  });

  it('returns 0 for text that is not a number', () => {
    expect(manToWon('abc')).toBe(0);
  });

  it('returns 0 for an empty string', () => {
    expect(manToWon('')).toBe(0);
  });

  it('returns 0 for a non-finite number', () => {
    expect(manToWon(Number.NaN)).toBe(0);
  });
});

describe('won (원 콤마 표기)', () => {
  it('adds thousands separators', () => {
    expect(won(1_234_567)).toBe('1,234,567');
  });

  it('shows zero without separators', () => {
    expect(won(0)).toBe('0');
  });
});

describe('signedMan', () => {
  it('prefixes a negative amount with U+2212 instead of a hyphen', () => {
    expect(signedMan(-144_200)).toBe('−14.42');
  });

  it('shows a positive amount without a sign', () => {
    expect(signedMan(5_000_000)).toBe('500');
  });

  it('shows zero without a sign', () => {
    expect(signedMan(0)).toBe('0');
  });
});

describe('budgetState (one wording for the budget everywhere)', () => {
  it('says how much is left', () => {
    expect(budgetState(184_000)).toEqual({
      over: false,
      amount: '18.4',
      text: '18.4만 남음',
      label: '남은 생활비',
    });
  });

  it('says how much it went over, without a sign', () => {
    expect(budgetState(-492_000)).toEqual({
      over: true,
      amount: '49.2',
      text: '49.2만 넘음',
      label: '넘은 생활비',
    });
  });

  it('treats an overrun that rounds to zero as left, never −0', () => {
    expect(budgetState(-300)).toMatchObject({ over: false, text: '0만 남음' });
    expect(budgetState(0).text).toBe('0만 남음');
  });
});

describe('man1 / eok', () => {
  it('rounds summary numbers to one man decimal', () => {
    expect(man1(1_291_861)).toBe('129.2');
    expect(man1(5_000_000)).toBe('500');
    expect(man1(-492_000)).toBe('-49.2');
    expect(man1(-300)).toBe('0');
  });

  it('writes big balances as 억 만', () => {
    expect(eok(324_800_000)).toBe('3억 2,480만');
    expect(eok(75_193_140)).toBe('7,519만');
    expect(eok(300_000_000)).toBe('3억');
    expect(eok(-30_000_000)).toBe('−3,000만');
    expect(eok(0)).toBe('0만');
  });
});
