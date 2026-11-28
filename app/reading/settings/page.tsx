import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { getSubscriptions } from '@/lib/reading/read';
import { getNotifyState } from '@/lib/notify/state';
import { SubscriptionsScreen } from '@/components/reading/SubscriptionsScreen';
import { notifyText } from '@/components/reading/format';

export const dynamic = 'force-dynamic';

/** 읽을거리 설정 `/reading/settings` - 구독 고르기. 알림 시각은 서비스 설정에 한 벌만 있고 여기는 링크만 */
export default async function ReadingSettingsPage() {
  // 허용 목록에 있는지 요청마다 확인한다
  const viewer = await currentUser();
  if (!viewer) redirect('/login');

  const [rows, notify] = await Promise.all([
    getSubscriptions(viewer),
    // 알림 상태를 못 읽어도 구독은 고를 수 있어야 한다 - 줄의 상태 글자만 뺀다
    getNotifyState(viewer).catch((err) => {
      console.warn('[reading] 알림 설정을 읽지 못했습니다', err);
      return null;
    }),
  ]);
  const pref = notify?.prefs.find((p) => p.area === 'reading' && p.type === 'daily');

  return <SubscriptionsScreen rows={rows} notify={pref ? notifyText(pref) : null} />;
}
