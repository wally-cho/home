import 'server-only';
import { db, type Db } from '../db';
import { allowedIds } from '../members';
import { syncCalendarsOnTick } from '../calendar';
import { NOTIFY_KINDS } from './kinds';
import { BUILDERS } from './builders';
import { dailyKey, dueSlot, kstOf } from './due';
import { prefsForKind } from './prefs';
import { claim, closeStale, deliver, dispatchPending, hasKey, pruneNotifications, recordSkipped } from './outbox';
import { deviceCount, vapid } from './push';

/**
 * 앱 안의 1분 틱. **"배치를 만들지 않는다"의 하나뿐인 예외다** - 정해진 시각의 알림은 누군가 그 시각에
 * 깨워야 하고, 일(구독·키·DB)은 어차피 컨테이너 안에 있다. 크론·스케줄러 서비스를 늘리지 않는다.
 * 일은 둘이다 - 정해진 시각의 알림, 그리고 매시 정각의 일정 동기화(`syncCalendarsOnTick`, 2026-12-05).
 * 일정 동기화는 알림 일 **뒤에** 돈다 - 바깥 요청(요청마다 10초 제한)이 정해진 시각의 알림을 늦추지 않게.
 *
 * 시작은 `instrumentation.ts`가 한다 - nodejs 런타임이고, 빌드 단계가 아니고, `NOTIFY_TICK === 'on'`
 * (배포 스크립트에만 있다 - 로컬 dev는 운영 DB를 보므로 로컬 틱이 운영 사용자에게 보내면 안 된다).
 *
 *   - 겹치지 않는다. 틱이 1분을 넘기면(피드가 느리면) 다음 틱은 건너뛴다
 *   - 컨테이너가 잠깐 둘이어도 dedupe_key가 한 번만 보내게 한다
 *   - 던지지 않는다. 오류는 로그에 남기고 다음 틱이 돈다
 *   - 키가 없으면(로컬·CI) 알림 일은 아무것도 안 한다. 일정 동기화만 돈다(새 일정 알림 줄은 넣지 않는다)
 */

let running = false;
let lastPruneYmd: string | null = null;

/** 틱 한 번. 테스트가 시계를 넣어 부른다. 보낸 알림 수를 돌려준다 */
export async function runTick(now: Date = new Date(), d: Db = db): Promise<number> {
  if (!vapid()) {
    await syncCalendars(now);
    return 0;
  }
  let sent = 0;
  await closeStale(d);
  const people = allowedIds();
  for (const kind of NOTIFY_KINDS) {
    if (kind.type !== 'daily') continue;
    const builder = BUILDERS[kind.key];
    if (!builder) continue;
    for (const { kakaoId, pref } of await prefsForKind(kind, people, d)) {
      if (!pref.enabled || pref.atMin === null || pref.days === null) continue;
      const slot = dueSlot({ atMin: pref.atMin, days: pref.days }, now);
      if (!slot) continue;
      const key = dailyKey(kind.key, kakaoId, slot);
      if (await hasKey(key, d)) continue;
      // 기기가 없으면 기록도 남기지 않는다 - 유예 안에 기기를 켜면 그날 것을 받는다
      if ((await deviceCount(kakaoId, undefined, d)) === 0) continue;
      try {
        await builder.prepare?.(kakaoId, d);
        const msg = await builder.build(kakaoId, now, d);
        const base = { kakaoId, kind: kind.key, dedupeKey: key };
        if (!msg) {
          await recordSkipped({ ...base, title: '보낼 것 없음', body: '', url: kind.url }, d);
          continue;
        }
        const m = { ...base, ...msg };
        const id = await claim(m, d);
        if (id === null) continue;
        const res = await deliver(id, m, d);
        if (res.sent > 0) sent++;
      } catch (err) {
        console.error(`[notify] ${kind.key} ${kakaoId} 실패`, err);
      }
    }
  }
  sent += await dispatchPending(undefined, d);
  // 알림 일 뒤에 - 바깥 요청이 정해진 시각의 알림을 늦추지 않게. 찾은 새 일정 알림은 바로 이어서 보낸다
  await syncCalendars(now);
  sent += await dispatchPending(undefined, d);
  const today = kstOf(now).ymd;
  if (lastPruneYmd !== today) {
    lastPruneYmd = today;
    await pruneNotifications(d);
  }
  return sent;
}

/** 매시 정각의 일정 동기화. 던지지 않는다 - 알림 일과 다음 틱을 막지 않는다 */
async function syncCalendars(now: Date): Promise<void> {
  try {
    await syncCalendarsOnTick(now);
  } catch (err) {
    console.error('[notify] 일정 동기화 실패', err);
  }
}

/** 겹침 막기를 씌운 틱 */
export async function tickOnce(now: Date = new Date()): Promise<void> {
  if (running) return;
  running = true;
  try {
    await runTick(now);
  } catch (err) {
    console.error('[notify] 틱 실패', err);
  } finally {
    running = false;
  }
}

declare global {
  var __homeNotifyTimer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * 타이머만 걸고 바로 돌아온다(`register`는 서버가 요청을 받기 전에 끝나야 한다). 분 경계 + 5초에 맞춘
 * 뒤 60초마다. 전역 가드로 dev HMR·이중 호출에도 타이머는 하나다. 첫 틱은 곧바로 돈다 - 재시작 중에
 * 지나간 예정 시각을 30분 유예 안에서 메운다.
 */
export function startTick(): void {
  if (globalThis.__homeNotifyTimer) return;
  const schedule = () => {
    const ms = 65_000 - (Date.now() % 60_000);
    globalThis.__homeNotifyTimer = setTimeout(() => {
      void tickOnce().finally(schedule);
    }, ms);
    globalThis.__homeNotifyTimer.unref?.();
  };
  globalThis.__homeNotifyTimer = setTimeout(() => {
    void tickOnce().finally(schedule);
  }, 1_000);
  globalThis.__homeNotifyTimer.unref?.();
  console.log('[notify] 1분 틱을 시작합니다');
}
