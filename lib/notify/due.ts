/**
 * 시각형 알림이 지금 보낼 때인가. 순수 함수 - 틱 판단의 중심이라 테스트가 시계를 넣어 부른다.
 *
 * 예정 시각 T(그 날 KST 00:00 + at_min분)에 대해 `T <= 지금 < T + 30분`이면 보낸다. 배포 재시작이나
 * 짧은 장애는 다음 틱이 메우고, 30분을 넘으면 건너뛴다 - 정오에 오는 "아침 새 글"은 안 오는 것보다
 * 나쁘다. 23:50 같은 시각은 유예가 자정을 넘으므로 어제 칸도 본다. 요일은 **그 칸의 날** 기준이다.
 * KST는 서머타임이 없고, 컨테이너 TZ에 기대지 않으려고 직접 9시간을 더한다.
 */

export const GRACE_MIN = 30;
const KST_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

/** 그 시각의 KST 날짜·요일·분 */
export function kstOf(now: Date): { ymd: string; dow: number; min: number } {
  const k = new Date(now.getTime() + KST_MS);
  return {
    ymd: k.toISOString().slice(0, 10),
    dow: k.getUTCDay(),
    min: k.getUTCHours() * 60 + k.getUTCMinutes(),
  };
}

/** 보낼 칸의 날짜(KST 'YYYY-MM-DD'). 지금이 어느 칸의 유예 안도 아니면 null */
export function dueSlot(
  pref: { atMin: number; days: number },
  now: Date,
  graceMin = GRACE_MIN,
): string | null {
  const t = now.getTime();
  const k = new Date(t + KST_MS);
  const midnightUtc = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - KST_MS;
  for (const back of [0, 1]) {
    const dayStart = midnightUtc - back * DAY_MS;
    const slot = dayStart + pref.atMin * 60_000;
    if (t < slot || t >= slot + graceMin * 60_000) continue;
    const day = kstOf(new Date(dayStart));
    if ((pref.days >> day.dow) & 1) return day.ymd;
  }
  return null;
}

/** 중복 방지 키. 한 사람·한 종류·한 날에 하나 */
export function dailyKey(kind: string, kakaoId: string, ymd: string): string {
  return `${kind}:${kakaoId}:${ymd}`;
}
