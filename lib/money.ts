/**
 * 금액은 전부 원 단위 정수로 저장한다. 표시만 갈린다.
 *   계획   만원 (소수 둘째 자리까지) - 71.42
 *   기록   원                        - 8,500
 *   상환표 원                        - 366,891
 *
 * 만원 입력은 100원 단위까지만 표현된다(2.01만원 = 20,100원). 엑셀도 그 정밀도였다.
 */

/** 원 → 만원 표시. 뒤의 0은 떼고 최대 두 자리 */
export function man(won: number): string {
  const v = won / 10000;
  const s = (Math.round(v * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

/** 만원 표시 → 원. 소수 둘째 자리에서 반올림한다 */
export function manToWon(input: string | number): number {
  const v = typeof input === 'number' ? input : parseFloat(String(input).replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 10000);
}

/** 원 단위 콤마 표기 */
export function won(v: number): string {
  return v.toLocaleString('ko-KR');
}

/** 부호를 붙인 만원 표기. 음수는 −(U+2212)를 쓴다 */
export function signedMan(v: number): string {
  return (v >= 0 ? '' : '−') + man(Math.abs(v));
}

/** 원 → 만원 한 자리. 결론 숫자와 하루치처럼 크게 읽는 값에 쓴다 - 18.43보다 18.4가 빨리 읽힌다 */
export function man1(won: number): string {
  const s = (Math.round(won / 1000) / 10).toFixed(1).replace(/\.0$/, '');
  return s === '-0' ? '0' : s;
}

/**
 * 큰 원 단위를 `억 만`으로. 만 아래는 반올림한다. 표시만 한다 - 계산에 쓰지 않는다.
 *   324,800,000 → 3억 2,480만
 *    75,193,140 → 7,519만
 *   300,000,000 → 3억
 */
export function eok(v: number): string {
  const neg = v < 0;
  const totalMan = Math.round(Math.abs(v) / 10000);
  const e = Math.floor(totalMan / 10000);
  const m = totalMan % 10000;
  const parts: string[] = [];
  if (e) parts.push(`${e.toLocaleString('ko-KR')}억`);
  if (m || !e) parts.push(`${m.toLocaleString('ko-KR')}만`);
  return (neg && totalMan ? '−' : '') + parts.join(' ');
}

/**
 * 유동 예산의 상태를 한 가지 말로. 허브·요약·기록 시트가 모두 이것을 쓴다 - 같은 숫자를 화면마다
 * `예산보다 더`, `초과`, `남은 −49.2만`으로 다르게 부르면 무엇이 같은 말인지 알 수 없다.
 *   남았으면 `18.4만 남음`, 넘었으면 `49.2만 넘음`. 만원 한 자리에서 0이 되면 남음 쪽이다
 */
export function budgetState(left: number): {
  over: boolean;
  /** 부호 없는 만원 한 자리 - '49.2' */
  amount: string;
  /** '49.2만 넘음' / '18.4만 남음' */
  text: string;
  /** 결론 숫자 위의 라벨 - '넘은 생활비' / '남은 생활비' */
  label: string;
} {
  const amount = man1(Math.abs(left));
  const over = left < 0 && amount !== '0';
  return {
    over,
    amount,
    text: `${amount}만 ${over ? '넘음' : '남음'}`,
    label: over ? '넘은 생활비' : '남은 생활비',
  };
}
