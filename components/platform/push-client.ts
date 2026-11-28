'use client';

import { deletePushSubscription, savePushSubscription } from '@/lib/actions';
import { unwrap } from '@/lib/result';

/**
 * 웹 푸시의 브라우저 쪽. 서비스 워커 등록, 이 기기의 상태, 구독과 해제.
 * 공개키는 `NEXT_PUBLIC_`가 아니다 - 서버 컴포넌트가 런타임 환경변수를 읽어 prop으로 넘긴다
 * (이미지는 SSM 없이 빌드된다).
 */

/**
 * 이 기기 상태(design-spec m-3, 위에서부터 먼저 맞는 것).
 * nokey 서버에 키 없음 · ios 홈 화면 앱이 아닌 iPhone · unsupported · denied 권한 거부 ·
 * on 받는 중 · lost 권한은 있는데 구독이 없음 · default 아직 안 물음
 */
export type DeviceState = 'nokey' | 'ios' | 'unsupported' | 'denied' | 'on' | 'lost' | 'default';

function isIOS(): boolean {
  const ua = navigator.userAgent;
  // iPadOS는 데스크톱 Safari로 자신을 소개한다 - 터치 지점 수로 가른다
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches
  );
}

function supported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** 이미 등록된 서비스 워커의 이 기기 구독. 등록하지 않는다 */
async function existing(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription() : null;
}

export async function deviceState(publicKey: string | null): Promise<DeviceState> {
  if (!publicKey) return 'nokey';
  // iOS는 홈 화면 앱에서만 푸시가 있다. 그 밖에서는 PushManager 자체가 없어 '지원 안 함'으로 보이면 안 된다
  if (isIOS() && !isStandalone()) return 'ios';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission === 'default') return 'default';
  return (await existing()) ? 'on' : 'lost';
}

/** 서버가 알아볼 이 기기 이름(40자) */
function deviceLabel(): string {
  const ua = navigator.userAgent;
  if (isIOS()) return /iPad|Macintosh/.test(ua) ? 'iPad' : 'iPhone';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return '브라우저';
}

function register(): Promise<ServiceWorkerRegistration> {
  // 서비스 워커 파일을 HTTP 캐시에서 꺼내지 않는다 - 고친 sw.js가 바로 퍼진다
  return navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * 서버에 적는다. 서버가 이 주소를 푸시 서버에서 죽었다고(404·410) 기억하고 있으면 `resubscribe`를
 * 돌려준다 - 그때는 브라우저 구독을 풀고 같은 키로 새로 받아 한 번만 다시 적는다(되풀이하지 않는다).
 * 옛 구독의 키를 쓰므로 공개키 prop이 없는 셸에서도 된다. 키를 모르면 풀기만 한다 - 상태 줄이
 * '연결이 끊겼습니다 · 다시 연결'이 된다
 */
async function save(sub: PushSubscription, renew = true): Promise<void> {
  const json = sub.toJSON();
  const r: unknown = unwrap(
    await savePushSubscription(
      {
        endpoint: json.endpoint ?? sub.endpoint,
        keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
      },
      deviceLabel(),
    ),
  );
  const gone =
    typeof r === 'object' && r !== null && (r as { resubscribe?: unknown }).resubscribe === true;
  if (!gone || !renew) return;
  const key = sub.options?.applicationServerKey ?? null;
  await sub.unsubscribe();
  if (!key) return;
  const reg = await navigator.serviceWorker.ready;
  const fresh = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
  await save(fresh, false);
}

/**
 * 권한을 묻는다. **탭 핸들러 안에서 첫 await로** 불러야 한다 - iOS는 제스처 밖의 요청을 무시한다
 */
export function askPermission(): Promise<NotificationPermission> {
  return Notification.requestPermission();
}

/** 이 기기를 구독하고 서버에 적는다. 권한은 이미 있어야 한다. 실패하면 던진다 */
export async function subscribeDevice(publicKey: string): Promise<void> {
  await register();
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }));
  await save(sub);
}

/** 이 기기의 구독 주소. 테스트 알림을 이 기기 하나로만 보낼 때 */
export async function deviceEndpoint(): Promise<string | undefined> {
  return (await existing())?.endpoint;
}

/** 이 기기 끄기 - 브라우저 구독을 풀고 서버에서도 지운다 */
export async function unsubscribeDevice(): Promise<void> {
  const sub = await existing();
  if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe();
  unwrap(await deletePushSubscription(endpoint));
}

let synced = false;

/**
 * 앱을 열 때 한 번, 이 기기의 구독을 서버에 다시 맞춘다. 푸시 서버가 구독을 갈아끼웠거나
 * 서버가 410으로 지운 뒤 브라우저에는 남아 있는 경우를 메운다. 권한이 없으면 아무것도 안 한다 -
 * 여기서 권한을 묻지 않는다. 실패는 조용히 넘긴다(다음에 열 때 다시 맞춘다)
 */
export async function resyncPush(): Promise<void> {
  if (synced) return;
  synced = true;
  try {
    if (!supported() || Notification.permission !== 'granted') return;
    // sw.js를 고쳤으면 여기서 새 것으로 바뀐다
    await register();
    const sub = await existing();
    if (sub) await save(sub);
  } catch (err) {
    console.warn('[push] 이 기기 구독을 맞추지 못했습니다', err);
  }
}
