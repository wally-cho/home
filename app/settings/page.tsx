import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { auth, currentUser } from '@/auth';
import { arrangeAreas, getAreaPrefs } from '@/lib/area-prefs';
import { getMembersCached } from '@/lib/members';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { ServiceSettings } from '@/components/platform/ServiceSettings';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '서비스 설정' };

/** 서비스 설정. 영역 밖이라 하단 네비가 없고 `완료`는 허브로 간다 */
export default async function ServiceSettingsPage() {
  // 허용 목록에 있는지 요청마다 확인한다
  const me = await currentUser();
  if (!me) redirect('/login');

  const [session, prefs, members] = await Promise.all([auth(), getAreaPrefs(), getMembersCached()]);
  const areas = arrangeAreas(prefs).map((x) => ({ slug: x.area.slug, hidden: x.hidden }));

  return (
    <PlatformShell>
      <ServiceSettings
        areas={areas}
        userName={session?.user?.name ?? null}
        // 배포가 이미지에 넣어주면 보인다(짧은 커밋 해시). 없으면 줄째 숨긴다
        version={process.env.APP_VERSION ?? null}
        members={members.map((m) => ({ kakao_id: m.kakao_id, name: m.name, hue: m.hue }))}
        me={me}
      />
    </PlatformShell>
  );
}
