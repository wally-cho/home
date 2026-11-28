import { Suspense } from 'react';
import Link from 'next/link';
import { currentUser } from '@/auth';
import { getHubCard } from '@/lib/hub';
import { dowOf } from '@/lib/month';
import type { Area } from '@/lib/areas';
import { EmptyState } from '../ui/EmptyState';
import { GEAR } from '../ui/icons';
import { Wordmark } from '../shell/Wordmark';
import { QuickBar } from '../shell/QuickBar';
import { HubCard, HubCardSkeleton } from './HubCard';

/** 영역의 첫 탭. 월이 있는 영역은 언제나 이번 달로 연다 - 어제 본 달이 오늘의 결론을 틀리게 만든다 */
export function areaEntryHref(area: Area, ym: string): string {
  return area.axis === 'month' ? `/${area.slug}?m=${ym}` : `/${area.slug}`;
}

/** 카드 하나. 요약은 영역마다 따로 기다린다 - 한 영역이 허브 전체를 막지 않는다 */
export async function HubCardLoader({ area, ym }: { area: Area; ym: string }) {
  // 보는 사람을 넘겨야 할 일 카드가 담당을 `나`로 부른다
  const summary = area.summary
    ? await getHubCard(area.slug, { viewer: await currentUser() })
    : null;
  return <HubCard area={area} summary={summary} href={areaEntryHref(area, ym)} />;
}

/**
 * 허브 `/` - 플랫폼의 앞문. 지금 각 영역이 어떤가(카드)와 매일 하는 입력(빠른 실행 줄).
 * 영역 안의 목록·그래프·편집, 월 선택은 두지 않는다. 허브는 언제나 '지금'이다.
 */
export function Hub({ areas, today }: { areas: Area[]; today: { ymd: string; ym: string } }) {
  const m = Number(today.ymd.slice(5, 7));
  const d = Number(today.ymd.slice(8, 10));
  const quick = areas.flatMap((a) => (a.quick ? [a.quick] : []));

  return (
    <>
      <header className="ui-topbar hub-top">
        <Wordmark as="h1" />
        <span className="ui-topbar-sp" />
        <span className="hub-date">
          <span className="num">{m}</span>월 <span className="num">{d}</span>일 (
          {dowOf(today.ym, d)})
        </span>
        <Link href="/settings" className="ui-iconbtn" aria-label="서비스 설정">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {GEAR}
          </svg>
        </Link>
      </header>
      <main className={'ui-screen hub' + (quick.length ? ' has-quick' : '')}>
        {areas.length === 0 && (
          <div className="ui-card">
            <EmptyState
              text="서비스 설정에서 영역을 켜세요"
              action={{ label: '서비스 설정', href: '/settings' }}
            />
          </div>
        )}
        {areas.map((a) => (
          <Suspense key={a.slug} fallback={<HubCardSkeleton area={a} />}>
            <HubCardLoader area={a} ym={today.ym} />
          </Suspense>
        ))}
      </main>
      <QuickBar actions={quick} />
    </>
  );
}
