import Link from 'next/link';
import type { Area } from '@/lib/areas';
import type { AreaSummary } from '@/lib/hub';
import { AreaTile } from '../shell/AreaTile';
import { Skeleton } from '../ui/Skeleton';

/**
 * 허브의 영역 카드. 카드 전체가 그 영역으로 가는 링크다(오른쪽 위 `›`).
 * 왼쪽 아이콘 타일, 오른쪽에 이름(작게)과 결론 한 줄(`headline`), 그 아래 보조 줄 최대 둘.
 * 영역이 여섯·여덟이 되어도 한 화면에 들어가도록 카드 하나를 100~120px로 둔다.
 * 요약이 없는 영역은 이름만 있는 작은 카드다.
 */
export function HubCard({
  area,
  summary,
  href,
}: {
  area: Area;
  summary: AreaSummary | null;
  href: string;
}) {
  // 보조 줄은 둘까지. 경고가 있으면 경고가 둘째 줄을 차지한다 - 카드 높이가 늘지 않게
  const lines = summary ? summary.lines.slice(0, summary.alert ? 1 : 2) : [];
  return (
    <Link
      href={summary?.href ?? href}
      className={'hub-card ui-card' + (summary ? '' : ' is-small')}
    >
      <AreaTile area={area} size={36} />
      <span className="hub-card-main">
        <span className="hub-card-name">{area.name}</span>
        {summary && (
          <span className={`hub-card-headline is-${summary.tone}`}>{summary.headline}</span>
        )}
        {lines.map((l, i) => (
          <span key={i} className="hub-card-line">
            {l}
          </span>
        ))}
        {summary?.alert && <span className="hub-card-line neg">{summary.alert}</span>}
      </span>
      <span className="hub-card-go" aria-hidden="true">
        ›
      </span>
    </Link>
  );
}

/** 카드가 오기 전. 영역 이름은 먼저 보인다 - 무엇을 기다리는지 안다 */
export function HubCardSkeleton({ area }: { area: Area }) {
  return (
    <div className="hub-card ui-card" aria-busy="true" aria-label={`${area.name} 불러오는 중`}>
      <AreaTile area={area} size={36} />
      <span className="hub-card-main">
        <span className="hub-card-name">{area.name}</span>
        <Skeleton h={22} w="60%" />
        <Skeleton h={14} w="80%" className="ui-skel-gap" />
      </span>
    </div>
  );
}
