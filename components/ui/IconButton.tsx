/** 44x44 아이콘 버튼. 글자가 없으므로 이름(`label`)이 반드시 있다 */
export function IconButton({
  label,
  icon,
  spin,
  className,
  ...rest
}: {
  label: string;
  icon: React.ReactNode;
  /** 가져오는 중처럼 아이콘을 돌린다 */
  spin?: boolean;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'>) {
  return (
    <button
      type="button"
      aria-label={label}
      className={'ui-iconbtn' + (spin ? ' is-spin' : '') + (className ? ' ' + className : '')}
      {...rest}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {icon}
      </svg>
    </button>
  );
}
