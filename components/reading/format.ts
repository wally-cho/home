/**
 * 읽을거리 화면의 날짜·묶음 계산. DB가 없어 서버·클라이언트가 같이 쓴다.
 * 시각 문자열은 UTC `'YYYY-MM-DD HH:MM:SS'`로 온다(DB 세션이 +00:00). 묶음과 표기는 KST로 한다.
 */
const KST = 'Asia/Seoul';
const DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: KST,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const HM = new Intl.DateTimeFormat('en-GB', {
  timeZone: KST,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const DOW = ['일', '월', '화', '수', '목', '금', '토'];

/** 링크 저장한 글의 가상 피드 slug(`lib/reading/catalog.ts`의 LINK_SLUG와 같다) */
export const LINK_FEED = 'link';
/** 한 피드가 하루(KST)에 보이는 글 - 서버의 상한과 같은 값. 구독 줄의 `3건만 보임`을 가른다 */
export const PER_FEED_DAY = 3;
/** 요약의 처음 줄 수, `더 보기`마다 더하는 수 */
export const PAGE = 40;
/** 보관의 처음 줄 수, `더 보기`마다 더하는 수 */
export const SAVED_PAGE = 50;

/**
 * `방금` · `12분 전` · `3시간 전` · `2일 전`. `components/ui/SyncStatus`의 `ago`와 같은 말이다 -
 * 그 파일은 `'use client'`라 서버가 함께 읽는 이 파일에서 가져오지 않는다
 */
export function ago(iso: string | null, now: number): string {
  if (!iso) return '아직 안 가져옴';
  const m = Math.floor((now - utcMs(iso)) / 60000);
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  return `${Math.floor(h / 24)}일 전`;
}

/** 렌더 시각. 서버가 한 번 정해 넘기면 서버와 브라우저의 `3분 전`이 갈리지 않는다 */
export const nowMs = () => Date.now();

export function utcMs(s: string): number {
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z').getTime();
}

/** 그 시각의 KST 날짜 `YYYY-MM-DD` */
export function kstYmd(s: string | number): string {
  return DAY.format(typeof s === 'number' ? s : utcMs(s));
}

const ymdUtc = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

/** a에서 b까지 며칠(b가 뒤면 양수) */
export function daysBetween(a: string, b: string): number {
  return Math.round((ymdUtc(b) - ymdUtc(a)) / 86_400_000);
}

const dowOf = (ymd: string) => DOW[new Date(ymdUtc(ymd)).getUTCDay()];
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;

export type GroupKey = 'today' | 'yesterday' | 'week';

export const GROUP_TITLES: Record<GroupKey, string> = {
  today: '오늘',
  yesterday: '어제',
  week: '지난 며칠',
};

type Dated = { id: number; at: string };

/**
 * 요약의 줄을 오늘 · 어제 · 지난 며칠로 나눈다. 7일 창과 피드당 하루 3건 상한은 서버(`visibleItems`)가
 * 한 곳에서 건다 - 허브의 `오늘 N건`, 알림의 `새 글 N개`와 같은 수를 세야 하므로 화면은 다시 거르지
 * 않는다. 순서는 서버가 준 최신순 그대로, 미래 시각은 오늘로 센다.
 */
export function readingRows<T extends Dated>(
  items: T[],
  todayYmd: string,
): { item: T; group: GroupKey }[] {
  return items.map((item) => {
    const diff = Math.max(0, daysBetween(kstYmd(item.at), todayYmd));
    return { item, group: diff === 0 ? 'today' : diff === 1 ? 'yesterday' : 'week' };
  });
}

/** 이어진 같은 키끼리 묶는다(순서는 그대로) */
export function runs<T, K extends string>(rows: { item: T; group: K }[]): { key: K; list: T[] }[] {
  const out: { key: K; list: T[] }[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.key === r.group) last.list.push(r.item);
    else out.push({ key: r.group, list: [r.item] });
  }
  return out;
}

/**
 * 요약 줄의 시각. 오늘 `3시간 전`, 어제 `21:40`, 지난 며칠 `11/26 (수)`.
 * 피드에 게시 시각이 없던 글(`dated: false`)은 null - `at`이 처음 본 시각이라 전부 `방금`이 된다
 */
export function readingTime(
  a: { at: string; dated: boolean },
  group: GroupKey,
  now: number,
): string | null {
  if (!a.dated) return null;
  if (group === 'today') return ago(a.at, now);
  if (group === 'yesterday') return HM.format(utcMs(a.at));
  const day = kstYmd(a.at);
  return `${md(day)} (${dowOf(day)})`;
}

/** 보관 묶음 머리 - 보관한 날 기준 `오늘` `어제` `11월 24일 (월)` */
export function savedDayTitle(ymd: string, todayYmd: string): string {
  const diff = daysBetween(ymd, todayYmd);
  if (diff <= 0) return '오늘';
  if (diff === 1) return '어제';
  const [y, m, d] = ymd.split('-').map(Number);
  const head = y === Number(todayYmd.slice(0, 4)) ? '' : `${y}년 `;
  return `${head}${m}월 ${d}일 (${dowOf(ymd)})`;
}

/** 보관 줄의 둘째 줄 오른쪽 - 게시일 `11/26`, 링크로 저장한 글은 `링크`, 게시 시각을 모르면 null */
export function savedTime(a: { at: string; feed: string; dated: boolean }): string | null {
  if (a.feed === LINK_FEED) return '링크';
  return a.dated ? md(kstYmd(a.at)) : null;
}

/**
 * 링크 저장 칸의 주소를 다듬는다. 앞뒤 공백을 걷고 스킴이 없으면 https를 붙인다.
 * http·https가 아니거나, 공백이 있거나, 호스트에 점이 없으면 null(저장 버튼이 꺼진다)
 */
export function normalizeLink(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname.includes('.') || u.hostname.startsWith('.') || u.hostname.endsWith('.')) {
      return null;
    }
    return withScheme;
  } catch {
    return null;
  }
}

/** 사이트 주소의 호스트(`www.` 뺀 것). 못 읽으면 그대로 */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** 카탈로그의 `rate`가 하루 상한을 넘는 피드면 true(`하루 50건`) */
export function overDailyCap(rate: string | undefined): boolean {
  const m = rate?.match(/하루\s*(\d+)\s*건/);
  return !!m && Number(m[1]) > PER_FEED_DAY;
}

/** 알림 줄의 상태 글자 - `매일 08:00` / `평일 18:30` / `꺼짐` */
export function notifyText(p: { enabled: boolean; atMin: number | null; days: number | null }): string {
  if (!p.enabled) return '꺼짐';
  const m = p.atMin ?? 0;
  const hm = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  // 요일은 매일·평일 둘뿐이다(평일 = 월~금 비트 62)
  return `${p.days === 62 ? '평일' : '매일'} ${hm}`;
}
