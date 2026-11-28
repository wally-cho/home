import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { getSavedList } from '@/lib/reading/read';
import { today } from '@/lib/month';
import { SavedScreen } from '@/components/reading/SavedScreen';

export const dynamic = 'force-dynamic';

/** 보관 `/reading/saved`. 내가 보관한 글, 최근 보관 순 */
export default async function ReadingSavedPage() {
  // 허용 목록에 있는지 요청마다 확인한다
  const viewer = await currentUser();
  if (!viewer) redirect('/login');

  return <SavedScreen items={await getSavedList(viewer)} today={today().ymd} />;
}
