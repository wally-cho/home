import { isYm } from './month';

/**
 * 서버 액션 입력 검증. 순수 함수만 둔다.
 *
 * 화면이 이미 막고 있어도 서버 액션은 화면 밖에서도 불린다. 시작월이 '2026-8'로
 * 들어가면 월 문자열 비교가 조용히 틀리고, 길이를 넘는 메모는 MySQL 원문 오류
 * (`Data too long`)로 사용자에게 간다. 그래서 여기서 먼저 막고 DB의 CHECK
 * (`009`~`011`)는 마지막 그물로 둔다. 범위는 둘이 같다.
 *
 * 긴 글은 자르지 않고 오류를 낸다 - 자르면 사용자가 모른다. 그룹·수단·카테고리
 * 이름만 예전처럼 자른다(화면 입력칸이 이미 그 길이다).
 */

export class InputError extends Error {}

function fail(msg: string): never {
  throw new InputError(msg);
}

export const ENTRY_MAX = 99_999_999;
export const PLAN_MAX = 9_999_999_999;

function int(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) ? v : null;
}

function id(v: unknown, what: string): number {
  const n = int(v);
  if (n === null || n <= 0) fail(`잘못된 ${what}입니다`);
  return n;
}

function optionalId(v: unknown, what: string): number | null {
  return v === null || v === undefined ? null : id(v, what);
}

/** 앞뒤 공백을 거두고 비면 null. 길이를 넘으면 오류 */
export function text(v: unknown, max: number, what: string): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') fail(`잘못된 ${what}입니다`);
  const s = v.trim();
  if (!s) return null;
  if ([...s].length > max) fail(`${what}은 ${max}자까지입니다`);
  return s;
}

/** 이름. 비면 오류, 길면 자른다(그룹·수단·카테고리·캘린더) */
export function name(v: unknown, max: number): string {
  const s = typeof v === 'string' ? [...v.trim()].slice(0, max).join('') : '';
  if (!s) fail('이름을 넣어주세요');
  return s;
}

export function ym(v: unknown): string {
  if (typeof v !== 'string' || !isYm(v)) fail('잘못된 월입니다');
  return v;
}

function optionalYm(v: unknown, what: string): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || !isYm(v.trim())) fail(`${what}은 2024-03 처럼 넣어주세요`);
  return v.trim();
}

/** 'YYYY-MM-DD'이고 실제로 있는 날짜인가 (2월 30일을 막는다) */
export function isYmd(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

export interface EntryInput {
  amount: number;
  categoryId: number;
  methodId: number | null;
  occurredOn: string;
  memo: string | null;
}

export function parseEntryInput(raw: {
  amount: unknown;
  categoryId: unknown;
  methodId?: unknown;
  occurredOn: unknown;
  memo?: unknown;
}): EntryInput {
  const amount = int(raw.amount);
  if (amount === null || amount <= 0) fail('금액을 넣어주세요');
  if (amount > ENTRY_MAX) fail('금액이 너무 큽니다');
  if (!isYmd(raw.occurredOn)) fail('잘못된 날짜입니다');
  return {
    amount,
    categoryId: id(raw.categoryId, '카테고리'),
    methodId: optionalId(raw.methodId, '지급 수단'),
    occurredOn: raw.occurredOn,
    memo: text(raw.memo, 40, '메모'),
  };
}

/** 계획 금액. 0을 허용한다(자리만 남긴 항목). 반올림해서 원 단위 정수로 */
export function planAmount(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('금액을 넣어주세요');
  const n = Math.round(v);
  if (n < 0) fail('금액은 0 이상이어야 합니다');
  if (n > PLAN_MAX) fail('금액이 너무 큽니다');
  return n;
}

export interface ItemInput {
  id: number | null;
  groupId: number;
  name: string | null;
  amount: number;
  payDay: number | null;
  startYm: string | null;
  endYm: string | null;
  memo: string | null;
  accrues: boolean;
  loanId: number | null;
  onlyThisMonth: boolean;
  ym: string;
}

export function parseItemInput(raw: {
  id: unknown;
  groupId: unknown;
  name: unknown;
  amount: unknown;
  payDay: unknown;
  startYm: unknown;
  endYm: unknown;
  memo: unknown;
  accrues: unknown;
  loanId: unknown;
  onlyThisMonth: unknown;
  ym: unknown;
}): ItemInput {
  let payDay: number | null = null;
  if (raw.payDay !== null && raw.payDay !== undefined) {
    const p = int(raw.payDay);
    if (p === null || p < 1 || p > 32) fail('잘못된 결제일입니다');
    payDay = p;
  }
  const startYm = optionalYm(raw.startYm, '시작월');
  const endYm = optionalYm(raw.endYm, '종료월');
  if (startYm && endYm && startYm > endYm) fail('종료월이 시작월보다 앞섭니다');
  return {
    id: optionalId(raw.id, '항목'),
    groupId: id(raw.groupId, '그룹'),
    name: text(raw.name, 12, '이름'),
    amount: planAmount(raw.amount),
    payDay,
    startYm,
    endYm,
    memo: text(raw.memo, 40, '메모'),
    accrues: raw.accrues === true,
    loanId: optionalId(raw.loanId, '대출'),
    onlyThisMonth: raw.onlyThisMonth === true,
    ym: ym(raw.ym),
  };
}

export interface GroupInput {
  id: number | null;
  name: string;
  methodId: number | null;
  isVariable: boolean;
  kind: 'income' | 'expense';
}

export function parseGroupInput(raw: {
  id: unknown;
  name: unknown;
  methodId: unknown;
  isVariable: unknown;
  kind: unknown;
}): GroupInput {
  if (raw.kind !== 'income' && raw.kind !== 'expense') fail('잘못된 종류입니다');
  return {
    id: optionalId(raw.id, '그룹'),
    name: name(raw.name, 12),
    methodId: optionalId(raw.methodId, '지급 수단'),
    isVariable: raw.isVariable === true,
    kind: raw.kind,
  };
}

/** 대출 원금·이자. 0 이상의 정수 */
export function nonNegativeInt(v: unknown, msg: string): number {
  const n = int(v);
  if (n === null || n < 0) fail(msg);
  return n;
}

export { id as parseId };

/** 반복 규칙. 세 모양만 받는다 - daily · weekly:<0-6>(0 = 일요일) · monthly:<1-32>(32 = 말일) */
export type RepeatRule = 'daily' | `weekly:${number}` | `monthly:${number}`;

export function isRepeatRule(v: unknown): v is RepeatRule {
  return typeof v === 'string' && /^(daily|weekly:[0-6]|monthly:([1-9]|[12][0-9]|3[0-2]))$/.test(v);
}

export interface TodoInput {
  title: string;
  memo: string | null;
  /** 카카오 회원번호. null = 같이 */
  assignee: string | null;
  dueOn: string | null;
  repeatRule: RepeatRule | null;
}

/**
 * 할 일 입력. 담당은 허용 목록에 있는 사람이거나 null(같이)이어야 한다 - 목록에서 빠진 사람에게
 * 맡기면 아무도 안 보는 할 일이 된다. `members`는 호출하는 쪽이 허용 목록에서 넘긴다.
 *
 * 반복에는 기준일이 필요하다. 기한 없이 반복을 고르면 기한을 오늘(`todayYmd`)로 채운다.
 */
export function parseTodoInput(
  raw: {
    title: unknown;
    memo?: unknown;
    assignee?: unknown;
    dueOn?: unknown;
    repeatRule?: unknown;
  },
  members: string[],
  todayYmd: string,
): TodoInput {
  const title = text(raw.title, 60, '제목');
  if (!title) fail('할 일을 적어주세요');
  let assignee: string | null = null;
  if (raw.assignee !== null && raw.assignee !== undefined && raw.assignee !== '') {
    if (typeof raw.assignee !== 'string' || !members.includes(raw.assignee))
      fail('담당을 다시 골라주세요');
    assignee = raw.assignee;
  }
  let dueOn: string | null = null;
  if (raw.dueOn !== null && raw.dueOn !== undefined && raw.dueOn !== '') {
    if (!isYmd(raw.dueOn)) fail('잘못된 날짜입니다');
    dueOn = raw.dueOn;
  }
  let repeatRule: RepeatRule | null = null;
  if (raw.repeatRule !== null && raw.repeatRule !== undefined && raw.repeatRule !== '') {
    if (!isRepeatRule(raw.repeatRule)) fail('잘못된 반복입니다');
    repeatRule = raw.repeatRule;
  }
  if (repeatRule && !dueOn) dueOn = todayYmd;
  return { title, memo: text(raw.memo, 200, '메모'), assignee, dueOn, repeatRule };
}

/* ── 읽을거리 ─────────────────────────────────────────────── */

/** 카탈로그 slug 하나. 모르는 것은 받지 않는다(`known`은 lib/reading/catalog.ts의 slug들) */
export function parseSlug(v: unknown, known: (slug: string) => boolean): string {
  if (typeof v !== 'string' || !known(v)) fail('잘못된 피드입니다');
  return v;
}

/** 구독할 slug 전부. 겹친 것은 하나로 */
export function parseSlugList(v: unknown, known: (slug: string) => boolean): string[] {
  if (!Array.isArray(v) || v.length > 500) fail('잘못된 피드입니다');
  return [...new Set(v.map((s) => parseSlug(s, known)))];
}

export type BundleInput = 'design' | 'backend' | 'both';

export function parseBundle(v: unknown): BundleInput {
  if (v !== 'design' && v !== 'backend' && v !== 'both') fail('잘못된 묶음입니다');
  return v;
}

/** 링크 저장 주소. 스킴이 없으면 https://를 붙인다. http/https만, 700자, 아이디가 든 주소는 안 받는다 */
export function parseLinkUrl(v: unknown): string {
  const raw = text(v, 700, '주소');
  if (!raw) fail('주소를 넣어주세요');
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    fail('주소를 다시 확인해 주세요');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') fail('http나 https 주소만 저장합니다');
  if (!u.hostname || !u.hostname.includes('.') || u.username || u.password)
    fail('주소를 다시 확인해 주세요');
  if (u.href.length > 700) fail('주소는 700자까지입니다');
  return u.href;
}

/* ── 알림 ─────────────────────────────────────────────────── */

/**
 * 푸시 서버 호스트 허용 목록. 서버는 클라이언트가 준 endpoint로 POST한다 - CalDAV가 네이버 출처 밖으로
 * 안 나가는 것과 같은 이유로, 브라우저 회사의 푸시 서버가 아니면 저장하지도 보내지도 않는다.
 */
export function isPushEndpoint(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 1024) return false;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  if (u.port !== '' && u.port !== '443') return false;
  const h = u.hostname.toLowerCase();
  return (
    h === 'fcm.googleapis.com' ||
    h === 'updates.push.services.mozilla.com' ||
    h === 'push.apple.com' ||
    h.endsWith('.push.apple.com') ||
    h.endsWith('.notify.windows.com')
  );
}

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string | null;
}

/** `PushSubscription.toJSON()` 모양. p256dh는 65바이트(base64url 87자 안팎), auth는 16바이트(22자 안팎) */
export function parsePushSubscription(v: unknown, label?: unknown): PushSubscriptionInput {
  const o = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  if (!o || typeof o !== 'object') fail('잘못된 구독입니다');
  if (!isPushEndpoint(o.endpoint)) fail('지원하지 않는 알림 서버입니다');
  const p256dh = o.keys?.p256dh;
  const auth = o.keys?.auth;
  if (typeof p256dh !== 'string' || !B64URL.test(p256dh) || p256dh.length < 80 || p256dh.length > 128)
    fail('잘못된 구독입니다');
  if (typeof auth !== 'string' || !B64URL.test(auth) || auth.length < 16 || auth.length > 64)
    fail('잘못된 구독입니다');
  return { endpoint: o.endpoint, p256dh, auth, label: text(label, 40, '기기 이름') };
}

export interface NotifyPrefInput {
  enabled: boolean;
  /** KST 분 0~1439. 사건형은 null */
  atMin: number | null;
  /** 요일 비트 1~127. 사건형은 null */
  days: number | null;
}

/** 알림 설정 한 줄. 범위는 028의 CHECK와 같다 */
export function parseNotifyPref(type: 'daily' | 'event', v: unknown): NotifyPrefInput {
  const o = v as { enabled?: unknown; atMin?: unknown; days?: unknown } | null;
  if (!o || typeof o !== 'object' || typeof o.enabled !== 'boolean') fail('잘못된 알림 설정입니다');
  if (type === 'event') return { enabled: o.enabled, atMin: null, days: null };
  const at = int(o.atMin);
  if (at === null || at < 0 || at > 1439) fail('잘못된 시각입니다');
  const days = int(o.days);
  if (days === null || days < 1 || days > 127) fail('요일을 하나는 골라주세요');
  return { enabled: o.enabled, atMin: at, days };
}
