/**
 * 진행 막대. 높이 6(기본)·10. 넘치면 채움 100%에 빨강.
 * `marker`는 세로 눈금 위치(같은 단위의 값).
 */
export function ProgressBar({
  value,
  max,
  marker,
  tone = 'ink',
  height = 6,
  label,
  className,
}: {
  value: number;
  max: number;
  marker?: number;
  tone?: 'ink' | 'accent' | 'neg';
  height?: 6 | 10;
  label?: string;
  className?: string;
}) {
  const over = max > 0 && value > max;
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const fillTone = over ? 'neg' : tone;
  return (
    <div
      className={`ui-progress is-h${height}` + (className ? ' ' + className : '')}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
    >
      <i className={`is-${fillTone}`} style={{ width: `${pct}%` }} />
      {marker !== undefined && max > 0 && (
        <span
          className="ui-progress-mark"
          style={{ left: `${Math.min(100, (marker / max) * 100)}%` }}
        />
      )}
    </div>
  );
}
