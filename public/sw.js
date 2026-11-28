// home 서비스 워커. 웹 푸시만 맡는다 - 오프라인 캐시는 두지 않는다.
//
// push: **언제나 알림을 띄운다.** 띄우지 않으면 iOS가 "조용한 푸시"로 세어 세 번 만에 구독을 지운다.
// 그래서 "앱이 열려 있으면 안 띄우기" 같은 억제를 넣지 않고, showNotification을 waitUntil로 건다.
// notificationclick: 열린 창이 있으면 그 창을 그 주소로 옮겨 앞으로, 없으면 새로 연다.
// 주소는 같은 출처만 받는다(페이로드가 바깥 주소를 주면 첫 화면으로). 문자열 모양으로 거르지 않고
// URL로 풀어 출처를 비교한다 - '/\evil.com'은 '/'로 시작해도 브라우저가 바깥 주소로 읽는다.
// tag가 같으면 어제 알림을 갈아끼우므로 renotify를 켠다 - 안 켜면 Chrome이 소리도 표시도 없이 바꾼다.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function samePath(url) {
  if (typeof url !== 'string') return '/';
  try {
    const u = new URL(url, self.location.origin);
    return u.origin === self.location.origin ? u.pathname + u.search + u.hash : '/';
  } catch {
    return '/';
  }
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'home';
  const tag = typeof data.tag === 'string' && data.tag ? data.tag : undefined;
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : '',
      tag,
      renotify: !!tag,
      icon: '/icon.png',
      badge: '/icon.png',
      data: { url: samePath(data.url) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = samePath(event.notification.data && event.notification.data.url);
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
          return client.navigate(target).then((c) => (c || client).focus()).catch(() => client.focus());
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
