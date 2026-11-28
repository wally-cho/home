/**
 * 사람색. 구성원(member.hue)이 이 표의 번호를 갖는다. 서버와 클라이언트가 함께 읽는다.
 *
 * 카테고리 색과 다른 표다. 상태색(연두 = 조작, 빨강 = 지출·초과)과 카테고리 식별색과 겹치지
 * 않게 채도를 한 단계 올렸다 - 사람은 한 화면에 둘뿐이라 서로 확실히 갈려야 한다.
 * 순서를 바꾸지 않는다. DB에는 번호만 있다.
 */
export const PERSON_COLORS = [
  '#4F7FD9',
  '#E0864A',
  '#8E6CCF',
  '#2F9C8F',
  '#D0577C',
  '#6B7684',
] as const;

/** 아직 아무도 안 쓴 첫 번째 사람색 번호. 다 쓰였으면 가장 적게 쓰인 것 */
export function nextPersonHue(used: number[]): number {
  const count = (h: number) => used.filter((u) => u === h).length;
  let best = 0;
  for (let h = 1; h < PERSON_COLORS.length; h++) if (count(h) < count(best)) best = h;
  return best;
}
