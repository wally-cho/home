/* 할 일 화면이 쓰는 날짜·사람·반복 표기. 서버와 클라이언트가 함께 쓴다('use client'를 붙이지 않는다) */

import { daysInMonth } from '@/lib/month';
import { PERSON_COLORS } from '@/lib/people';

export type RepeatRule = 'daily' | `weekly:${number}` | `monthly:${number}`;

const DOW = ['일', '월', '화', '수', '목', '금', '토'];

/** 사람색 표는 lib/people.ts 한 곳에 있다(서버·클라이언트 공용) */
export { PERSON_COLORS };

export const personColor = (hue: number | null | undefined) =>
  PERSON_COLORS[
    (((hue ?? 0) % PERSON_COLORS.length) + PERSON_COLORS.length) % PERSON_COLORS.length
  ];

export interface Member {
  kakao_id: string;
  name: string;
  hue: number;
}

/** `같이`의 점 - 두 사람 색을 반반. 줄·칩·시트가 같은 모양을 쓴다 */
export function sharedColor(members: Member[]): string {
  const [a, b] = members;
  return `linear-gradient(90deg, ${personColor(a?.hue ?? 0)} 50%, ${personColor(b?.hue ?? 1)} 50%)`;
}

/**
 * `?who=`에 쓰는 이름. 주소창·스크린샷에 카카오 회원번호가 찍히지 않게 별칭만 쓴다.
 * 안에서는 `me` · 구성원 번호 · `both`로 다룬다. 상대는 둘이 쓰는 사이트라 하나뿐이다
 */
export function whoToParam(
  who: string | null,
  me: string | null,
  members: Member[],
): string | null {
  if (!who) return null;
  if (who === 'me') return 'me';
  if (who === 'both') return 'together';
  return members.find((m) => m.kakao_id !== me)?.kakao_id === who ? 'partner' : null;
}

/** 주소의 별칭을 안의 값으로. 모르는 값은 null(전체) - 깨진 주소가 빈 목록을 만들지 않게 */
export function whoFromParam(
  param: string | undefined,
  me: string | null,
  members: Member[],
): string | null {
  if (param === 'me') return 'me';
  if (param === 'together') return 'both';
  if (param === 'partner') return members.find((m) => m.kakao_id !== me)?.kakao_id ?? null;
  return null;
}

/**
 * 담당을 부르는 말 - **보는 사람 기준**이다. 자기는 `나`, 상대는 구성원 이름, 둘 다는 `같이`.
 * 같은 목록을 둘이 보지만 각자 "나"가 자기다.
 */
export function personLabel(id: string | null, me: string | null, members: Member[]): string {
  if (!id) return '같이';
  if (id === me) return '나';
  return members.find((m) => m.kakao_id === id)?.name ?? '구성원';
}

/** 끝낸 사람 - `내가 끝냄` / `나래가 끝냄` */
export function doneByLabel(id: string | null, me: string | null, members: Member[]): string {
  if (id && id === me) return '내가 끝냄';
  const name = members.find((m) => m.kakao_id === id)?.name ?? '누군가';
  return `${name}${hasBatchim(name) ? '이' : '가'} 끝냄`;
}

/** 받침이 있는가. 이름 뒤 조사(이/가)를 고른다. 한글이 아니면 받침 없음으로 본다 */
function hasBatchim(word: string): boolean {
  const c = word.charCodeAt(word.length - 1);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
}

/* ── 날짜 ─────────────────────────────────────────────────── */

const utc = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

export function addDays(ymd: string, n: number): string {
  const t = utc(ymd);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

export const dowIndex = (ymd: string) => utc(ymd).getUTCDay();

/** `12/20 (일)` */
/** `11/28` - 끝낸 일 줄의 원래 기한처럼 요일까지는 필요 없는 곳 */
export function monthDay(ymd: string): string {
  return `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
}

export function shortDate(ymd: string): string {
  return `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))} (${DOW[dowIndex(ymd)]})`;
}

/** 이번 주말 - 이번 토요일. 오늘이 토·일이면 오늘 */
export function weekendOf(today: string): string {
  const d = dowIndex(today);
  if (d === 6 || d === 0) return today;
  return addDays(today, 6 - d);
}

/** 두 날 사이 일수(b - a) */
export function daysBetween(a: string, b: string): number {
  return Math.round((utc(b).getTime() - utc(a).getTime()) / 86_400_000);
}

/**
 * 줄의 기한 표기. 밀린 일 `2일 지남`, 오늘은 생략(묶음 머리가 말한다),
 * 이번 주 `토요일`, 그 뒤 `12/20 (일)`.
 */
export function dueLabel(
  due: string | null,
  today: string,
): { text: string; overdue: boolean } | null {
  if (!due) return null;
  if (due < today) return { text: `${daysBetween(due, today)}일 지남`, overdue: true };
  if (due === today) return null;
  // 시트의 칩과 같은 이름 - 같은 값이 `내일`과 `일요일` 두 이름을 갖지 않게
  if (due === addDays(today, 1)) return { text: '내일', overdue: false };
  if (due <= addDays(today, 6)) return { text: `${DOW[dowIndex(due)]}요일`, overdue: false };
  return { text: shortDate(due), overdue: false };
}

/* ── 반복 ─────────────────────────────────────────────────── */

/** `매일` · `매주 목` · `매달 15일` · `매달 말일` */
export function repeatLabel(rule: RepeatRule | string | null): string | null {
  if (!rule) return null;
  if (rule === 'daily') return '매일';
  const [kind, raw] = rule.split(':');
  const n = Number(raw);
  if (kind === 'weekly') return `매주 ${DOW[n] ?? ''}`;
  if (kind === 'monthly') return n === 32 ? '매달 말일' : `매달 ${n}일`;
  return null;
}

/**
 * 반복의 요일·날짜는 기한에서 가져온다(요일 고르는 칸을 따로 두지 않는다).
 * 기한이 그 달 말일이면 `매달 말일`(32)로 - 계획의 `pay_day = 32`와 같은 표현이다.
 */
export function rulesFor(due: string): { weekly: RepeatRule; monthly: RepeatRule } {
  const day = Number(due.slice(8, 10));
  const last = day === daysInMonth(due.slice(0, 7));
  return { weekly: `weekly:${dowIndex(due)}`, monthly: `monthly:${last ? 32 : day}` };
}

/* ── 끝낸 시각 ───────────────────────────────────────────── */

/** DB의 UTC `YYYY-MM-DD HH:MM:SS` → KST 날짜와 시각 */
export function kstOfUtc(s: string): { ymd: string; hm: string } {
  const t = new Date(s.replace(' ', 'T') + 'Z');
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(t);
  const v = (k: string) => p.find((x) => x.type === k)?.value ?? '';
  return { ymd: `${v('year')}-${v('month')}-${v('day')}`, hm: `${v('hour')}:${v('minute')}` };
}

/** 끝낸 날 묶음 머리 - `오늘` · `어제` · `11월 24일 (월)` */
export function doneDayLabel(ymd: string, today: string): string {
  if (ymd === today) return '오늘';
  if (ymd === addDays(today, -1)) return '어제';
  return `${Number(ymd.slice(5, 7))}월 ${Number(ymd.slice(8, 10))}일 (${DOW[dowIndex(ymd)]})`;
}

/** 이번 주(월~일)의 첫날 */
export function mondayOf(ymd: string): string {
  return addDays(ymd, -((dowIndex(ymd) + 6) % 7));
}
