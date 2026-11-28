import Link from 'next/link';

/** 카드 안 한 줄. 그림·아이콘 없이, 필요할 때만 버튼 하나 */
export function EmptyState({
  text,
  action,
}: {
  text: string;
  action?: { label: string; href?: string; onClick?: () => void };
}) {
  return (
    <div className="ui-empty">
      <p>{text}</p>
      {action &&
        (action.href ? (
          <Link className="ui-btn is-secondary is-sm" href={action.href}>
            {action.label}
          </Link>
        ) : (
          <button type="button" className="ui-btn is-secondary is-sm" onClick={action.onClick}>
            {action.label}
          </button>
        ))}
    </div>
  );
}
