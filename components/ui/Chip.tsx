/** 꼬리표(`적립 300만`, `이 달만`, `오늘`). 누를 수 없다 - 누를 수 있어 보이면 안 된다 */
export function Chip({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: 'neutral' | 'accent' | 'neg';
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span className={`ui-chip is-${tone}` + (className ? ' ' + className : '')}>{children}</span>
  );
}
