import { describe, expect, it } from 'vitest';
import {
  AREAS,
  READING,
  SCHEDULE,
  TODO,
  WALLET,
  areaBySlug,
  areaOfPath,
  contractErrors,
  hasNav,
  hrefOf,
  pathsOf,
  settingsHrefOf,
} from '@/lib/areas';

describe('area table invariants', () => {
  it('gives every area between one and four tabs', () => {
    for (const a of AREAS) {
      expect(a.tabs.length).toBeGreaterThanOrEqual(1);
      expect(a.tabs.length).toBeLessThanOrEqual(4);
    }
  });

  // [+]는 하단 네비 가운데다. 탭이 3이면 한쪽으로 치우친다
  it('gives an area with a quick action 2 or 4 tabs (or 1, then a bottom bar)', () => {
    for (const a of AREAS) if (a.quick) expect([1, 2, 4]).toContain(a.tabs.length);
  });

  it('names the first tab of a multi-tab area 요약', () => {
    for (const a of AREAS) if (a.tabs.length > 1) expect(a.tabs[0].label).toBe('요약');
  });

  it('uses a distinct identity hue per area', () => {
    const hues = AREAS.map((a) => a.hue);
    expect(new Set(hues).size).toBe(hues.length);
  });

  it('has unique slugs', () => {
    const slugs = AREAS.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('starts every area with a tab whose segment is empty (the area home)', () => {
    for (const a of AREAS) expect(a.tabs[0].seg).toBe('');
  });

  it('does not offer a quick add button in the read-only schedule area', () => {
    expect(SCHEDULE.quick).toBeNull();
  });

  it('opens the wallet entry sheet from its quick action', () => {
    expect(WALLET.quick).toEqual({ label: '생활비 기록', sheet: 'entry' });
  });

  it('draws a bottom nav only for areas with more than one tab', () => {
    expect(hasNav(WALLET)).toBe(true);
    expect(hasNav(SCHEDULE)).toBe(false);
  });

  it('points the gear at the area settings, or nowhere', () => {
    expect(settingsHrefOf(WALLET)).toBe('/wallet/settings');
    expect(settingsHrefOf({ ...SCHEDULE, settings: false })).toBeNull();
  });
});

describe('to-do area', () => {
  it('comes second by default and has no month, no settings, two tabs around [+]', () => {
    expect(AREAS.map((a) => a.slug)).toEqual(['wallet', 'todo', 'schedule', 'reading']);
    expect(TODO).toMatchObject({
      axis: 'none',
      settings: false,
      hue: 'a4',
      icon: 'check',
      summary: true,
    });
    expect(TODO.tabs.map((t) => [t.seg, t.label])).toEqual([
      ['', '요약'],
      ['done', '끝낸 일'],
    ]);
    expect(TODO.quick).toEqual({ label: '할 일 추가', sheet: 'todo' });
    expect(settingsHrefOf(TODO)).toBeNull();
    expect(pathsOf(TODO)).toEqual(['/todo', '/todo/done']);
  });
});

describe('reading area', () => {
  it('comes last by default with no month, two tabs around [+] and its own settings', () => {
    expect(READING).toMatchObject({
      slug: 'reading',
      name: '읽을거리',
      axis: 'none',
      settings: true,
      summary: true,
      hue: 'a5',
      icon: 'book',
    });
    expect(READING.tabs.map((t) => [t.seg, t.label])).toEqual([
      ['', '요약'],
      ['saved', '보관'],
    ]);
    expect(READING.quick).toEqual({ label: '링크 저장', sheet: 'reading' });
    expect(pathsOf(READING)).toEqual(['/reading', '/reading/saved']);
    expect(settingsHrefOf(READING)).toBe('/reading/settings');
  });
});

describe('contractErrors', () => {
  it('passes every registered area', () => {
    for (const a of AREAS) expect(contractErrors(a)).toEqual([]);
  });

  it('rejects three tabs with a quick action, a bad first tab and too many tabs', () => {
    const three = { ...WALLET, tabs: WALLET.tabs.slice(0, 3) };
    expect(contractErrors(three)).toEqual(['wallet: 빠른 실행이 있으면 탭은 2 또는 4다']);
    expect(contractErrors({ ...three, quick: null })).toEqual([]);
    const misnamed = { ...WALLET, tabs: [{ ...WALLET.tabs[0], label: '홈' }, WALLET.tabs[1]] };
    expect(contractErrors(misnamed)).toEqual(["wallet: 첫 탭 이름은 '요약'이다"]);
    const noRoot = { ...SCHEDULE, tabs: [{ seg: 'x', label: '일정', icon: 'calendar' as const }] };
    expect(contractErrors(noRoot)).toEqual(['schedule: 첫 탭은 영역의 첫 화면이다']);
    const five = { ...SCHEDULE, tabs: [...WALLET.tabs, WALLET.tabs[0]] };
    expect(contractErrors(five)).toContain('schedule: 탭은 1~4개다(5개)');
    expect(contractErrors({ ...SCHEDULE, tabs: [] })).toEqual(['schedule: 탭은 1~4개다(0개)']);
  });
});

describe('areaBySlug', () => {
  it('finds an area by slug', () => {
    expect(areaBySlug('schedule')).toBe(SCHEDULE);
  });

  it('returns undefined for an unknown slug', () => {
    expect(areaBySlug('notes')).toBeUndefined();
  });

  it('returns undefined for null and undefined', () => {
    expect(areaBySlug(null)).toBeUndefined();
    expect(areaBySlug(undefined)).toBeUndefined();
  });
});

describe('areaOfPath', () => {
  it('reads the first path segment', () => {
    expect(areaOfPath('/wallet/plan')).toBe(WALLET);
  });

  it('works for the area root', () => {
    expect(areaOfPath('/schedule')).toBe(SCHEDULE);
  });

  it('returns undefined outside any area', () => {
    expect(areaOfPath('/login')).toBeUndefined();
    expect(areaOfPath('/')).toBeUndefined();
  });
});

describe('hrefOf / pathsOf', () => {
  it('links the first tab to the area root without a trailing slash', () => {
    expect(hrefOf(WALLET, WALLET.tabs[0])).toBe('/wallet');
  });

  it('links other tabs under the area', () => {
    expect(hrefOf(WALLET, { seg: 'plan', label: '계획', icon: 'sheet' })).toBe('/wallet/plan');
  });

  it('lists every wallet screen for revalidation', () => {
    expect(pathsOf(WALLET)).toEqual(['/wallet', '/wallet/log', '/wallet/plan', '/wallet/loans']);
    expect(WALLET.tabs.map((t) => t.label)).toEqual(['요약', '기록', '계획', '대출']);
  });

  it('lists every schedule screen for revalidation', () => {
    expect(pathsOf(SCHEDULE)).toEqual(['/schedule']);
  });
});
