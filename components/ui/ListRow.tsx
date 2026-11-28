/**
 * 목록 한 줄 - 앞(배지·점·시간) · 제목 + 둘째 줄 · 뒤(금액·›·버튼). 최소 높이 52.
 * 각 영역은 고정 폭이다. 값이 비어도 다음 칸이 밀리지 않아야 눈이 세로로 훑는다.
 * `onClick`이 있으면 줄 전체가 버튼이다.
 */
export function ListRow({
  leading,
  title,
  sub,
  trailing,
  onClick,
  dim,
  flash,
  className,
  label,
}: {
  leading?: React.ReactNode;
  title: React.ReactNode;
  sub?: React.ReactNode;
  trailing?: React.ReactNode;
  onClick?: () => void;
  dim?: boolean;
  /** 방금 저장한 줄. 연두 바탕으로 나타났다가 흰색이 된다 */
  flash?: boolean;
  className?: string;
  /** 버튼일 때의 이름. 없으면 줄의 글자가 이름이 된다 */
  label?: string;
}) {
  const cls =
    'ui-row' +
    (onClick ? ' is-btn' : '') +
    (dim ? ' is-dim' : '') +
    (flash ? ' is-flash' : '') +
    (className ? ' ' + className : '');
  const inner = (
    <>
      {leading !== undefined && <span className="ui-row-lead">{leading}</span>}
      <span className="ui-row-main">
        <span className="ui-row-title">{title}</span>
        {sub ? <span className="ui-row-sub">{sub}</span> : null}
      </span>
      {trailing !== undefined && <span className="ui-row-trail">{trailing}</span>}
    </>
  );
  return onClick ? (
    <button type="button" className={cls} onClick={onClick} aria-label={label}>
      {inner}
    </button>
  ) : (
    <div className={cls}>{inner}</div>
  );
}
