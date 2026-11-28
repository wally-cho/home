/**
 * 서버가 뜰 때 한 번 돈다. 알림의 1분 틱(lib/notify/tick.ts)을 여기서 시작한다. 조건 셋이 다 맞아야 한다.
 *
 *   1. nodejs 런타임 - 엣지에는 DB도 web-push도 없다
 *   2. 빌드 단계가 아니다 - `next build`도 register를 부른다. 빌드 때 DB에 붙지 않는다
 *   3. `NOTIFY_TICK === 'on'` - 배포 스크립트에만 있다. 로컬 dev는 운영 DB를 보므로 로컬에서 틱이 돌면
 *      미완성 코드가 운영 사용자에게 푸시를 보낸다
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  if (process.env.NOTIFY_TICK !== 'on') return;
  const { startTick } = await import('./lib/notify/tick');
  startTick();
}
