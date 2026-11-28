/**
 * 계획 구성 막대. 지출 그룹을 이어 붙이고 수입 자리에 눈금을 둔다.
 * 막대의 100%는 max(합계, 눈금)이다 - 지출이 수입을 넘으면 눈금 오른쪽으로 삐져나온
 * 부분이 그대로 초과다. 범례는 두지 않는다. 아래 카드들의 점 색이 곧 범례다.
 */
export function StackBar({
  parts,
  marker,
  label,
}: {
  parts: { value: number; color: string; label?: string }[];
  marker?: number;
  label?: string;
}) {
  const sum = parts.reduce((a, p) => a + Math.max(0, p.value), 0);
  const total = Math.max(sum, marker ?? 0);
  return (
    <div className="ui-stack" role="img" aria-label={label}>
      {total > 0 &&
        parts
          .filter((p) => p.value > 0)
          .map((p, i) => (
            <i
              key={i}
              title={p.label}
              style={{ width: `${(p.value / total) * 100}%`, background: p.color }}
            />
          ))}
      {marker !== undefined && total > 0 && (
        <span className="ui-stack-mark" style={{ left: `${(marker / total) * 100}%` }} />
      )}
    </div>
  );
}
