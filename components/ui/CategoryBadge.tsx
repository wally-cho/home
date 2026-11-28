/** 기타(is_fallback)의 색. 회색이라 "분류 안 됨"으로 읽힌다 */
export const FALLBACK_HUE = 6;

/**
 * 카테고리 색은 DB에 저장된 번호(`category.hue`, 0~7)다. 정렬 순서로 고르면 순서가 바뀔 때마다
 * 같은 식비가 다른 색이 되고, id로 고르면 id에 구멍이 있어 기타와 식비가 같은 색이 됐다 -
 * 일곱 개뿐이라 색과 자리가 근육 기억의 전부다.
 */
export function hueClass(hue: number | null | undefined): string {
  const h = typeof hue === 'number' && hue >= 0 && hue <= 7 ? Math.floor(hue) : FALLBACK_HUE;
  return `c${h}`;
}

/** 배지 안의 한 글자. 이름은 옆이나 아래 라벨이 맡는다 */
export const faceOf = (name: string) => [...name][0] ?? '';

export function CategoryBadge({
  hue,
  name,
  size = 36,
  selected,
  className,
}: {
  hue: number | null | undefined;
  name: string;
  size?: 32 | 36 | 40;
  selected?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={
        `ui-badge ${hueClass(hue)} is-${size}` +
        (selected ? ' is-selected' : '') +
        (className ? ' ' + className : '')
      }
    >
      {faceOf(name)}
    </span>
  );
}
