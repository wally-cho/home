/** 불러오는 동안의 회색 덩어리. 빛이 지나가는 효과는 감소 모션이면 멈춘다 */
export function Skeleton({
  h = 16,
  w = '100%',
  r,
  className,
}: {
  h?: number | string;
  w?: number | string;
  r?: number | string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={'ui-skel' + (className ? ' ' + className : '')}
      style={{ height: h, width: w, borderRadius: r }}
    />
  );
}

/** 화면 모양의 스켈레톤. 결론 카드 하나 + 목록 카드 하나(줄 셋) */
export function ScreenSkeleton({
  hero = 196,
  rows = 3,
  grid = false,
}: {
  hero?: number;
  rows?: number;
  grid?: boolean;
}) {
  return (
    <div className="ui-screen" aria-busy="true" aria-label="불러오는 중">
      {grid ? (
        <div className="ui-card ui-skel-grid">
          {Array.from({ length: 35 }, (_, i) => (
            <Skeleton key={i} h={48} r={12} />
          ))}
        </div>
      ) : hero > 0 ? (
        <div className="ui-card">
          <Skeleton h={14} w={72} />
          <Skeleton h={40} w={140} className="ui-skel-gap" />
          <Skeleton h={14} w={160} className="ui-skel-gap" />
          {hero > 120 && <Skeleton h={hero - 110} className="ui-skel-gap" r={12} />}
        </div>
      ) : null}
      <div className="ui-card is-flush">
        {Array.from({ length: rows }, (_, i) => (
          <div className="ui-skel-row" key={i}>
            <Skeleton h={36} w={36} r={12} />
            <span className="ui-skel-lines">
              <Skeleton h={14} w="60%" />
              <Skeleton h={12} w="35%" />
            </span>
            <Skeleton h={14} w={56} />
          </div>
        ))}
      </div>
    </div>
  );
}
