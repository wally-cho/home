import 'server-only';
import { after } from 'next/server';
import { dispatchPending } from './outbox';
import { vapid } from './push';

/**
 * 사건형 알림을 커밋 뒤에 보낸다. 액션 모양:
 *
 *   requireUser → validate → transaction(tx => { 쓰기; ids.push(await enqueue(tx, …)) }) → refresh
 *   → dispatchAfter(ids)
 *
 * `after`는 응답을 보낸 뒤 돌아 저장 체감 속도에 영향이 없고, 종료 때 남은 콜백을 끝내고 나간다.
 * 그래도 놓친 pending은 다음 틱이 줍는다(5분까지). 지금은 생활비 기록(`addEntry`)이 쓴다.
 */
export function dispatchAfter(ids: (number | null)[]): void {
  const list = ids.filter((id): id is number => typeof id === 'number');
  if (list.length === 0 || !vapid()) return;
  after(async () => {
    try {
      await dispatchPending(list);
    } catch (err) {
      console.error('[notify] 사건 알림 발송 실패', err);
    }
  });
}
