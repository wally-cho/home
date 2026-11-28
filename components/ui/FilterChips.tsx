'use client';

/**
 * 범례가 곧 필터다. 색이 무엇을 뜻하는지 보여주면서 누르면 그것만 남는다.
 * 항목이 하나뿐이면 그리지 않는다 - 눌러도 아무 일이 없는 버튼이 된다.
 */
export function FilterChips<T extends string | number>({
  items,
  value,
  onChange,
  allLabel = '전체',
  label,
}: {
  items: { id: T; label: string; color?: string }[];
  /** null이면 전체 */
  value: T | null;
  onChange: (v: T | null) => void;
  allLabel?: string;
  label?: string;
}) {
  if (items.length < 2) return null;
  return (
    <div className="ui-chips" role="group" aria-label={label}>
      <button
        type="button"
        className="ui-chipbtn"
        aria-pressed={value === null}
        onClick={() => onChange(null)}
      >
        {allLabel}
      </button>
      {items.map((it) => (
        <button
          key={String(it.id)}
          type="button"
          className="ui-chipbtn"
          aria-pressed={value === it.id}
          onClick={() => onChange(value === it.id ? null : it.id)}
        >
          {it.color && <i style={{ background: it.color }} aria-hidden="true" />}
          {it.label}
        </button>
      ))}
    </div>
  );
}
