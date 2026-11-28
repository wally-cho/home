/** 흰 카드. 회색 캔버스 위에서 묶음을 만든다. `flush`면 패딩 없이(목록용) */
export function Card({
  flush,
  className,
  children,
  ...rest
}: { flush?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={'ui-card' + (flush ? ' is-flush' : '') + (className ? ' ' + className : '')}
      {...rest}
    >
      {children}
    </div>
  );
}
