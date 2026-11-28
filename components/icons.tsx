/**
 * 영역·탭 아이콘. 영역 표(`lib/areas.ts`)가 키로 고른다.
 *
 * 전부 24x24 뷰박스에 선만으로 그린다. 채우기를 쓰면 활성 탭의 굵기 변화가
 * 안 보인다 - 활성 표시는 색과 선 굵기가 맡는다.
 */
import type { IconKey } from '@/lib/areas';

export const ICONS: Record<IconKey, React.ReactNode> = {
  check: (
    <>
      <path d="M3 3h18v18H3z" />
      <path d="M7.5 12.5l3 3 6-7" />
    </>
  ),
  archive: <path d="M4 7h16v13H4zM3 4h18v3H3zM10 11h4" />,
  // 읽기 - 펼친 책. 가운데 접힌 선이 있어야 공책·종이와 갈린다
  book: (
    <path d="M12 6c-2-1.5-5-2-8-1.5V19c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V4.5c-3-.5-6 0-8 1.5zM12 6v14.5" />
  ),
  // 보관 - 기사 줄의 보관 버튼과 같은 모양이라야 "이것이 보관"이 읽힌다. archive는 끝낸 일이 쓴다
  bookmark: <path d="M7 4h10a1 1 0 011 1v15l-6-4-6 4V5a1 1 0 011-1z" />,
  home: <path d="M4 11l8-7 8 7v8a1 1 0 01-1 1h-4v-6H9v6H5a1 1 0 01-1-1z" />,
  wallet: <path d="M4 7h14a2 2 0 012 2v9a2 2 0 01-2 2H4zM4 7V6a2 2 0 012-2h10M16 13h2" />,
  gauge: <path d="M4 16a8 8 0 1116 0M12 16l4-5" />,
  receipt: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" />,
  calendar: <path d="M4 6h16v14H4zM4 10h16M9 4v4M15 4v4" />,
  // 계획 - 막대 셋. 영수증(기록)과 같은 '종이' 모양이면 글자로만 구분된다
  sheet: <path d="M4 20h16M7 16v-5M12 16V6M17 16v-8" />,
  card: (
    <>
      <rect x="2.5" y="6.5" width="19" height="11" rx="2.5" />
      <circle cx="12" cy="12" r="2.6" />
    </>
  ),
  list: (
    <>
      <path d="M9 7h11M9 12h11M9 17h7" />
      <circle cx="5" cy="7" r="1.2" />
      <circle cx="5" cy="12" r="1.2" />
      <circle cx="5" cy="17" r="1.2" />
    </>
  ),
};
