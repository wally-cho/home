import 'server-only';
import { cache } from 'react';
import { db, BOOK_ID, type Db } from './db';
import { AREAS, type Area } from './areas';

/**
 * 영역 순서·숨기기(서비스 설정). 두 사람 공용이다.
 *
 * 행은 선택이다. 행이 없는 영역은 표(AREAS) 순서로 뒤에 보이는 상태로 붙는다 -
 * 새 영역을 배포하면 아무것도 안 해도 바로 나타난다. 표에서 빠진 영역의 행은 무시한다.
 */

export interface AreaPrefRow {
  slug: string;
  sort_order: number;
  hidden: 0 | 1;
}

export const getAreaPrefs = cache(async function getAreaPrefs(d: Db = db): Promise<AreaPrefRow[]> {
  return d.query<AreaPrefRow>(
    `SELECT slug, sort_order, hidden FROM area_pref WHERE book_id = ? ORDER BY sort_order, slug`,
    [BOOK_ID],
  );
});

/** 표와 저장된 설정을 합쳐 보이는 순서대로. 숨긴 영역도 `hidden: true`로 남긴다(설정 화면용) */
export function arrangeAreas(
  prefs: AreaPrefRow[],
  areas: Area[] = AREAS,
): { area: Area; hidden: boolean }[] {
  const bySlug = new Map(areas.map((a) => [a.slug, a]));
  const out: { area: Area; hidden: boolean }[] = [];
  const seen = new Set<string>();
  for (const p of [...prefs].sort((a, b) => a.sort_order - b.sort_order)) {
    const area = bySlug.get(p.slug);
    if (!area || seen.has(p.slug)) continue;
    seen.add(p.slug);
    out.push({ area, hidden: !!Number(p.hidden) });
  }
  for (const a of areas) if (!seen.has(a.slug)) out.push({ area: a, hidden: false });
  return out;
}

/** 보이는 영역만, 설정한 순서대로. 허브 카드·스위치 타일·빠른 실행 줄이 쓴다 */
export const getVisibleAreas = cache(async function getVisibleAreas(d: Db = db): Promise<Area[]> {
  return arrangeAreas(await getAreaPrefs(d))
    .filter((x) => !x.hidden)
    .map((x) => x.area);
});
