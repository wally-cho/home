import { Skeleton } from '../ui/Skeleton';

/** 기사 줄 모양의 스켈레톤. 줄 하나 = 제목 두 줄 + 출처 + 보관 자리 */
export function ArticleSkeletonRows({ rows }: { rows: number }) {
  return (
    <div className="ui-card is-flush">
      {Array.from({ length: rows }, (_, i) => (
        <div className="reading-skel" key={i}>
          <span className="ui-skel-lines">
            <Skeleton h={16} w="88%" />
            <Skeleton h={16} w="52%" />
            <Skeleton h={14} w="34%" />
          </span>
          <Skeleton h={24} w={24} r={6} />
        </div>
      ))}
    </div>
  );
}

/** 묶음마다 머리 하나 + 줄들. `groups`는 묶음별 줄 수 */
export function ArticleSkeletonGroups({ groups }: { groups: number[] }) {
  return (
    <>
      {groups.map((rows, i) => (
        <div className="ui-section" key={i}>
          <div className="ui-section-head">
            <Skeleton h={13} w={40} />
          </div>
          <ArticleSkeletonRows rows={rows} />
        </div>
      ))}
    </>
  );
}

/** 탭 화면 전체의 스켈레톤(`loading.tsx`) */
export function ArticleSkeleton({ groups, sync }: { groups: number[]; sync?: boolean }) {
  return (
    <div className="ui-screen" aria-busy="true" aria-label="불러오는 중">
      {sync && (
        <div className="reading-sync">
          <Skeleton h={14} w={120} />
        </div>
      )}
      <ArticleSkeletonGroups groups={groups} />
    </div>
  );
}
