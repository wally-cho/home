/**
 * 섹션 머리 + 내용. 머리는 작은 회색 글자(`--t-cap`)이고 오른쪽에 보조 글자나 링크가 온다.
 * 섹션 사이 간격은 화면이 정한다.
 */
export function Section({
  title,
  aside,
  action,
  className,
  children,
}: {
  title: React.ReactNode;
  /** 오른쪽 보조 글자(`7일 안`) */
  aside?: React.ReactNode;
  /** 오른쪽 링크·버튼. aside보다 우선한다 */
  action?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <section className={'ui-section' + (className ? ' ' + className : '')}>
      <div className="ui-section-head">
        <h2>{title}</h2>
        {action ?? (aside !== undefined && <span className="ui-section-aside">{aside}</span>)}
      </div>
      {children}
    </section>
  );
}
