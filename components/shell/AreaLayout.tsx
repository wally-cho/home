import { Suspense } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { AREAS, areaBySlug } from '@/lib/areas';
import { getVisibleAreas } from '@/lib/area-prefs';
import { MONTH_COOKIE, pickYm, today } from '@/lib/month';
import { withQuickHosts } from '../platform/quick-hosts';
import { AreaShell } from './AreaShell';

/** 보이는 영역 순서. 읽지 못하면 표의 순서로 - 스위치가 비면 영역 사이를 못 옮긴다 */
export async function visibleSlugs(): Promise<string[]> {
  try {
    return (await getVisibleAreas()).map((a) => a.slug);
  } catch (err) {
    console.warn('[areas] 영역 순서를 읽지 못했습니다', err);
    return AREAS.map((a) => a.slug);
  }
}

/**
 * 영역 레이아웃 하나. `app/<slug>/layout.tsx`는 이것만 그린다.
 * 허용 목록 확인, 월 쿠키, 영역 순서, 빠른 실행 시트를 여기서 맞춘다 - 영역마다 다르게 쓰지 않는다.
 */
export async function AreaLayout({ slug, children }: { slug: string; children: React.ReactNode }) {
  // 허용 목록에 있는지 요청마다 확인한다. 레이아웃도 DB를 읽으므로 여기서도 막는다
  if (!(await currentUser())) redirect('/login');

  const area = areaBySlug(slug);
  if (!area) throw new Error(`표에 없는 영역입니다: ${slug}`);
  const t = today();
  const ym = pickYm(undefined, (await cookies()).get(MONTH_COOKIE)?.value);
  const areas = await visibleSlugs();
  const body = withQuickHosts(area.quick ? [area.quick.sheet] : [], children, ym);

  return (
    // useSearchParams를 읽는 클라이언트 셸이라 Suspense 안에 둔다
    <Suspense>
      <AreaShell areaSlug={area.slug} areas={areas} initialYm={ym} todayYm={t.ym}>
        {body}
      </AreaShell>
    </Suspense>
  );
}
