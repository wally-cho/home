import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 누르는 자리는 44px 이상이다(CLAUDE.md). jsdom은 레이아웃을 재지 않으므로 규칙을 CSS에서 읽는다.
 */
const css = readFileSync(new URL('../../app/styles/ui.css', import.meta.url), 'utf8');
const rule = (sel: string) => {
  const i = css.indexOf(`${sel} {`);
  expect(i, `${sel} 규칙이 없다`).toBeGreaterThan(-1);
  return css.slice(i, css.indexOf('}', i));
};

describe('tap targets', () => {
  it('draws pressable chips 44px tall, not just their hit area', () => {
    expect(rule('.ui-chipbtn')).toMatch(/height: var\(--tap\)/);
    const tokens = readFileSync(new URL('../../app/styles/tokens.css', import.meta.url), 'utf8');
    expect(tokens).toMatch(/--tap: 44px;/);
  });

  it('keeps the 51 x 31 switch but gives it a 59 x 45 hit area', () => {
    const sw = rule('.ui-switch');
    expect(sw).toMatch(/width: 51px/);
    expect(sw).toMatch(/height: 31px/);
    // 31 + 7 + 7 = 45, 51 + 4 + 4 = 59
    expect(rule('.ui-switch::before')).toMatch(/inset: -7px -4px/);
  });
});
