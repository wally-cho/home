import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { countSubscriptions, getReadingList, getReadingStatus } from '@/lib/reading/read';
import { refreshFeeds, staleFeeds } from '@/lib/reading/fetch';
import { today } from '@/lib/month';
import { ReadingSummaryScreen } from '@/components/reading/ReadingSummaryScreen';
import { nowMs } from '@/components/reading/format';

export const dynamic = 'force-dynamic';

/**
 * 읽을거리 요약 `/reading`. 배치를 만들지 않는다 - 화면을 열 때 내 구독 중 3시간 넘은 피드를
 * 가져온다. 가져오는 동안 흰 화면을 두지 않는다: 지금 있는 글로 그린 화면을 먼저 보내고
 * (돌아가는 새로고침 아이콘과 함께) 다 가져오면 그 자리를 새 것으로 갈아끼운다(일정과 같다)
 */
export default async function ReadingPage() {
  // 허용 목록에 있는지 요청마다 확인한다
  const viewer = await currentUser();
  if (!viewer) redirect('/login');

  const [items, subscribed, status, stale] = await Promise.all([
    getReadingList(viewer),
    countSubscriptions(viewer),
    getReadingStatus(viewer),
    staleFeeds(viewer),
  ]);
  const base = { subscribed, now: nowMs(), today: today().ymd };
  if (!stale.length) return <ReadingSummaryScreen items={items} status={status} {...base} />;

  return (
    <Suspense fallback={<ReadingSummaryScreen items={items} status={status} syncing {...base} />}>
      <Fetched viewer={viewer} stale={stale} subscribed={subscribed} />
    </Suspense>
  );
}

async function Fetched({
  viewer,
  stale,
  subscribed,
}: {
  viewer: string;
  stale: string[];
  subscribed: number;
}) {
  // 던지지 않는다 - 실패는 feed.fetch_error에 남고 동기화 줄이 말한다
  await refreshFeeds(stale);
  // 둘 다 cache()로 묶지 않은 읽기라 가져온 뒤의 값이 온다
  const [items, status] = await Promise.all([getReadingList(viewer), getReadingStatus(viewer)]);
  return (
    <ReadingSummaryScreen
      items={items}
      status={status}
      subscribed={subscribed}
      now={nowMs()}
      today={today().ymd}
    />
  );
}
