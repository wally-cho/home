import { eok, man, man1, won } from '@/lib/money';

export type AmountUnit = 'won' | 'man' | 'eok';

/**
 * 금액 표기는 여기 한 곳에서 만든다. 단위는 화면이 정한다 - 계획은 만원, 기록·상환표는 원.
 *
 * - `sign`: `auto`는 음수일 때만 −, `minus`는 값과 상관없이 −(지출 줄), `none`은 부호 없이 절댓값
 * - `negColor`: − 가 붙으면 빨강
 * - `suffix`: 단위 글자(원·만)를 붙인다. 계획 화면처럼 단위를 범례로 따로 둔 곳은 끈다
 * - `digits`: 만원 소수 자리. 결론 숫자는 1, 계획 금액은 2
 *
 * 음수 기호는 −(U+2212)다. 하이픈은 숫자 폭과 맞지 않는다.
 */
export function AmountText({
  value,
  unit = 'won',
  sign = 'auto',
  negColor = false,
  suffix = true,
  digits = 2,
  size,
  className,
}: {
  value: number;
  unit?: AmountUnit;
  sign?: 'auto' | 'minus' | 'none';
  negColor?: boolean;
  suffix?: boolean;
  digits?: 1 | 2;
  size?: 'hero' | 'head' | 'body' | 'sub';
  className?: string;
}) {
  const abs = Math.abs(value);
  const minus = sign === 'minus' ? abs !== 0 : sign === 'auto' ? value < 0 : false;
  let body: string;
  let unitText = '';
  if (unit === 'eok') {
    body = eok(abs);
  } else if (unit === 'man') {
    body = digits === 1 ? man1(abs) : man(abs);
    unitText = suffix ? '만' : '';
  } else {
    body = won(abs);
    unitText = suffix ? '원' : '';
  }
  // 반올림해서 0이 되면 부호를 뗀다 - `−0만`은 넘었다는 말인지 아닌지 알 수 없다
  const shown = minus && !/^0(\.0+)?(만)?$/.test(body);
  const cls =
    'num ui-amount' +
    (size ? ` is-${size}` : '') +
    (shown && negColor ? ' neg' : '') +
    (className ? ' ' + className : '');
  return (
    <span className={cls}>
      {shown ? '−' : ''}
      {body}
      {unitText && <span className="u">{unitText}</span>}
    </span>
  );
}
