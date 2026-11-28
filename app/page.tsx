import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { getVisibleAreas } from '@/lib/area-prefs';
import { AREAS, QUICK_MAX } from '@/lib/areas';
import { today } from '@/lib/month';
import { Hub } from '@/components/platform/Hub';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { withQuickHosts } from '@/components/platform/quick-hosts';

export const dynamic = 'force-dynamic';

/**
 * 허브 - 플랫폼의 앞문. 마지막 영역으로 보내지 않는다.
 *
 * 허브는 영역이 아니라서 "한 영역을 루트에 두면 그 영역만 특별해진다"에 걸리지 않는다 -
 * 영역이 여섯이 되어도 어느 하나가 루트를 차지하지 않는다. 매일 하는 일 둘(남은 돈,
 * 오늘 일정)은 카드에서 바로 보이고, 기록은 바닥의 빠른 실행 줄이 허브 위에서 연다.
 */
export default async function HubPage() {
  // 허용 목록에 있는지 요청마다 확인한다
  if (!(await currentUser())) redirect('/login');

  const t = today();
  let areas = AREAS;
  try {
    areas = await getVisibleAreas();
  } catch (err) {
    console.warn('[hub] 영역 순서를 읽지 못했습니다', err);
  }
  // QUICK_MAX를 클라이언트 모듈(QuickBar)에서 가져오지 않는다 - 서버에는 값이 아니라 참조가 온다
  const sheets = areas.flatMap((a) => (a.quick ? [a.quick.sheet] : [])).slice(0, QUICK_MAX);

  return (
    <PlatformShell>{withQuickHosts(sheets, <Hub areas={areas} today={t} />, t.ym)}</PlatformShell>
  );
}
