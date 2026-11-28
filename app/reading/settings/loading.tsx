import { Skeleton } from '@/components/ui/Skeleton';

/** 구독 설정 모양 - 추천 칩 줄 + 피드 줄 여덟 */
export default function Loading() {
  return (
    <div className="ui-screen" aria-busy="true" aria-label="불러오는 중">
      <Skeleton h={44} w="70%" r={22} />
      <div className="ui-card is-flush">
        {Array.from({ length: 8 }, (_, i) => (
          <div className="ui-skel-row" key={i}>
            <span className="ui-skel-lines">
              <Skeleton h={16} w="45%" />
              <Skeleton h={13} w="25%" />
            </span>
            <Skeleton h={31} w={51} r={16} />
          </div>
        ))}
      </div>
    </div>
  );
}
