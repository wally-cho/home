import 'server-only';
import { cache } from 'react';
import { db, type Db } from '../db';
import { prefsOf, type NotifyPrefState } from './prefs';
import { deviceCount, vapid } from './push';

export type { NotifyPrefState };

export type NotifyState = {
  /** VAPID 키가 있는가. false면 섹션은 '이 서버에서는 알림을 보낼 수 없습니다' 한 줄 */
  canSend: boolean;
  /** applicationServerKey. 서버 컴포넌트가 클라이언트 컴포넌트에 prop으로 넘긴다 */
  publicKey: string | null;
  prefs: NotifyPrefState[];
  /** 서버에 저장된 내 기기 수 */
  devices: number;
};

/** 서비스 설정의 알림 섹션 */
export const getNotifyState = cache(async function getNotifyState(
  viewer: string,
  d: Db = db,
): Promise<NotifyState> {
  const keys = vapid();
  const [prefs, devices] = await Promise.all([prefsOf(viewer, d), deviceCount(viewer, undefined, d)]);
  return { canSend: !!keys, publicKey: keys?.publicKey ?? null, prefs, devices };
});
