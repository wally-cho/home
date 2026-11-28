import { IconButton } from '../ui/IconButton';

/** 보관 - 탭 아이콘(`bookmark`)과 같은 모양이라야 "이것이 보관"이 읽힌다 */
export const BOOKMARK = <path d="M7 4h10a1 1 0 011 1v15l-6-4-6 4V5a1 1 0 011-1z" />;

export type Article = { id: number; title: string; url: string; source: string };

/**
 * 기사 한 줄. 줄 전체가 원문 링크(새 탭)이고 보관 버튼만 따로 눌린다 - 그래서 `ListRow`
 * (줄 전체가 버튼)를 쓰지 않는다. 줄에는 제목·출처·시각·보관 넷뿐이다. 썸네일·요약·읽음 표시가 없다.
 */
export function ArticleRow({
  article,
  time,
  saved,
  onToggleSave,
  flash,
  leaving,
}: {
  article: Article;
  /** 둘째 줄 오른쪽(`3시간 전`, `21:40`, `11/26 (수)`, `링크`). 게시 시각을 모르는 글은 null - 출처만 */
  time: string | null;
  saved: boolean;
  onToggleSave: () => void;
  flash?: boolean;
  leaving?: boolean;
}) {
  return (
    <div
      className={
        'reading-item' + (flash ? ' is-flash' : '') + (leaving ? ' is-leaving' : '')
      }
    >
      <a className="reading-main" href={article.url} target="_blank" rel="noopener noreferrer">
        <span className="reading-title">{article.title}</span>
        <span className="reading-sub">
          <span className="reading-src">{article.source}</span>
          {time && <span className="reading-time num">{time}</span>}
        </span>
      </a>
      <IconButton
        className="reading-save"
        label={`${article.title} 보관`}
        aria-pressed={saved}
        icon={BOOKMARK}
        onClick={onToggleSave}
      />
    </div>
  );
}
