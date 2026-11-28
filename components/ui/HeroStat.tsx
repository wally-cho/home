/**
 * 화면의 결론 하나 - 라벨 + 큰 숫자 + 보조 줄.
 * 한 화면에 결론은 하나다. 홈은 남은 생활비, 계획은 잔액, 대출은 이번 달 상환.
 * `neg`여도 숫자 색만 바꾼다. 아이콘·상자를 두면 오류처럼 보인다.
 */
export function HeroStat({
  label,
  value,
  tone = 'ok',
  sub,
  children,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  tone?: 'ok' | 'neg';
  sub?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="ui-hero">
      <div className="ui-hero-label">{label}</div>
      <div className={'ui-hero-value' + (tone === 'neg' ? ' neg' : '')}>{value}</div>
      {sub && <div className="ui-hero-sub">{sub}</div>}
      {children}
    </div>
  );
}
