export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'text';

/**
 * 버튼. 높이 52(기본)·44(`sm`).
 * `busy`면 비활성 + 글자를 `busyLabel`로 바꾼다 - 화면 전체를 막지 않고 누른 버튼만 막는다.
 */
export function Button({
  variant = 'primary',
  size = 'md',
  busy,
  busyLabel,
  block,
  className,
  disabled,
  children,
  type = 'button',
  ...rest
}: {
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  busy?: boolean;
  busyLabel?: string;
  block?: boolean;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      className={
        `ui-btn is-${variant}` +
        (size === 'sm' ? ' is-sm' : '') +
        (block ? ' is-block' : '') +
        (className ? ' ' + className : '')
      }
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy && busyLabel ? busyLabel : children}
    </button>
  );
}
