/* 선만으로 그린 24x24 아이콘 조각. <svg viewBox="0 0 24 24"> 안에 넣는다 */

export const Chevron = ({ dir = 'down' }: { dir?: 'down' | 'up' | 'left' | 'right' }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={`ui-chev is-${dir}`}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export const GEAR = (
  <>
    <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
    <circle cx="15" cy="8" r="2.2" />
    <circle cx="9" cy="16" r="2.2" />
  </>
);
export const PLUS = <path d="M12 5v14M5 12h14" />;
export const PREV = <path d="M15 5l-7 7 7 7" />;
export const NEXT = <path d="M9 5l7 7-7 7" />;
export const CHECK = <path d="M5 12.5l4.5 4.5L19 7.5" />;
