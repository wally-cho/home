'use server';

import { revalidatePath } from 'next/cache';
import { db, transaction, BOOK_ID } from './db';
import { currentUser, signOut as authSignOut } from '@/auth';
import { AREAS, WALLET, SCHEDULE, TODO, READING, pathsOf, type Area } from './areas';
import { findCalendars } from './caldav';
import { disconnectSource, upsertSource } from './calendar';
import { getLoanSchedule } from './loans';
import { allowedIds, MEMBER_NAME_MAX, writeMember } from './members';
import { PERSON_COLORS } from './people';
import { today } from './month';
import {
  addTodoRow,
  completeTodoRow,
  recompleteTodoRow,
  reopenTodoRow,
  setTodoDeleted,
  updateTodoRow,
} from './todo';
import type { ActionResult } from './result';
import { bundleSlugs, feedBySlug } from './reading/catalog';
import { fetchTitle } from './reading/link';
import { forceFeeds, refreshFeeds } from './reading/fetch';
import {
  addSubscriptions,
  removeSubscription,
  replaceSubscriptions,
  restoreSavedRow,
  saveItemRow,
  saveLinkRow,
  subscribedSlugs,
  unsaveItemRow,
} from './reading/writes';
import { kindByKey } from './notify/kinds';
import { dispatchAfter } from './notify/after';
import { deviceCount, sendToPerson, vapid } from './notify/push';
import { removePushSubscription, upsertPushSubscription, writeNotifyPref } from './notify/writes';
import {
  InputError,
  text as parseText,
  name as parseName,
  nonNegativeInt,
  parseEntryInput,
  parseGroupInput,
  parseId,
  parseItemInput,
  parseTodoInput,
  parseBundle,
  parseLinkUrl,
  parseNotifyPref,
  parsePushSubscription,
  parseSlug,
  parseSlugList,
  planAmount,
  ym as parseYm,
} from './validate';
import {
  archiveGroupRow,
  archiveItemRow,
  restoreGroupRow,
  restoreItemRow,
  writeAreaPrefs,
  deleteOverride,
  enqueueEntryNotice,
  removeMethod,
  reorder,
  setEntryDeleted,
  setItemSkipped,
  updateEntryRow,
  writeCategory,
  writeEntry,
  writeFlatLoan,
  writeGroup,
  writeItem,
  writeItemAmount,
  writeMethod,
} from './writes';

/**
 * 쓰기는 전부 서버 액션이다. API 라우트를 만들지 않는다 -
 * CloudFront 기본 동작이 AllViewer 원본 요청 정책이라 POST와 쿠키가 그대로 넘어간다.
 *
 * 모든 액션은 세션을 확인한다. proxy.ts는 쿠키가 있는지만 보므로
 * 실제 서명 검증은 여기서 한다.
 *
 * 액션은 `requireUser → 입력 검증(lib/validate.ts) → DB 일(lib/writes.ts) → refresh`만 한다.
 * 모든 액션은 `ActionResult`를 돌려준다(lib/result.ts). 사용자가 고칠 실패는 던지지 않는다.
 * 문장이 둘 이상인 쓰기는 `transaction()` 안에서 한다. 트랜잭션 안에서 fetch나
 * revalidatePath를 부르지 않는다.
 */
async function requireUser(): Promise<string> {
  // 로그인 만료는 예상된 입력 실패가 아니다. 던져서 화면의 오류 경계로 보낸다
  const id = await currentUser();
  if (!id) throw new Error('로그인이 필요합니다');
  return id;
}

/**
 * 사용자가 고칠 수 있는 실패를 `{ ok: false, error }`로 바꾼다. 그 밖의 오류는 그대로 던진다.
 * 이유는 lib/result.ts - 운영의 Next는 던진 오류의 문구를 지운다.
 *
 * DB 제약 위반도 여기서 사람 말로 바꾼다. 앱 검증이 먼저 막으므로 여기까지 오는 것은
 * 경쟁(상대가 방금 지운 카테고리로 저장)이나 화면 밖 호출뿐이다.
 */
async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    const error = expectedError(err);
    if (error === null) throw err;
    return { ok: false, error };
  }
}

function expectedError(err: unknown): string | null {
  if (err instanceof InputError) return err.message;
  switch ((err as { errno?: number }).errno) {
    case 1452:
      return '고르신 항목이 방금 지워졌습니다. 새로고침해 주세요';
    case 1062:
      return '같은 이름이 이미 있습니다';
    case 3819:
      return '값이 허용 범위를 벗어났습니다';
    default:
      return null;
  }
}

/**
 * 쓰기가 끝나고 다시 그릴 경로. 경로를 손으로 적지 않는다 - 새 화면을 붙였을 때
 * 그 화면만 옛 데이터를 보여주게 된다. 그 영역의 탭들과 영역 설정, 그리고 허브(`/`)다 -
 * 허브 카드가 가계부·일정의 숫자를 보여준다.
 */
function refreshArea(area: Area) {
  for (const p of pathsOf(area)) revalidatePath(p);
  revalidatePath(`/${area.slug}/settings`);
  revalidatePath('/');
}

function refresh() {
  refreshArea(WALLET);
}

function refreshTodo() {
  refreshArea(TODO);
}

// ── 생활비 기록 ─────────────────────────────────────────────

export async function addEntry(input: {
  amount: number;
  categoryId: number;
  methodId: number | null;
  occurredOn: string;
  memo?: string | null;
}) {
  const who = await requireUser();
  return run(async () => {
    const e = parseEntryInput(input);
    // 기록과 상대에게 갈 알림 줄을 한 트랜잭션에. 보내기는 커밋 뒤(실패해도 기록은 남는다)
    const { id, notices } = await transaction(async (tx) => {
      const id = await writeEntry(tx, who, e);
      return { id, notices: await enqueueEntryNotice(tx, who, id, e) };
    });
    refresh();
    dispatchAfter(notices);
    // 방금 넣은 줄의 5초 되돌리기가 이 id로 deleteEntry를 부른다
    return { id };
  });
}

export async function updateEntry(input: {
  id: number;
  amount: number;
  categoryId: number;
  methodId: number | null;
  occurredOn: string;
  memo?: string | null;
}) {
  await requireUser();
  return run(async () => {
    const e = parseEntryInput(input);
    await updateEntryRow(db, { ...e, id: parseId(input.id, '기록') });
    refresh();
  });
}

/** 삭제는 소프트 삭제다. 되돌리기가 되어야 하고, 상대가 지운 것도 복구해야 한다 */
export async function deleteEntry(id: number) {
  await requireUser();
  return run(async () => {
    await setEntryDeleted(db, parseId(id, '기록'), true);
    refresh();
  });
}

export async function restoreEntry(id: number) {
  await requireUser();
  return run(async () => {
    await setEntryDeleted(db, parseId(id, '기록'), false);
    refresh();
  });
}

// ── 월 계획 ─────────────────────────────────────────────────

/**
 * 목록에서 바로 고치는 금액. **그 달부터** 적용된다.
 *
 * 금액을 바꾸는 것은 "이 달부터 이렇게 낸다"는 뜻이다. 정의 하나를 고치면
 * override가 없는 지난 달 화면까지 따라 바뀌고, 그 달만 고치면 다음 달에
 * 또 고쳐야 한다. 둘 다 의도가 아니다.
 *
 * 그 달만 바꾸고 싶으면 상세 시트의 '이 달만 수정'을 쓴다.
 */
export async function setItemAmount(itemId: number, ym: string, amount: number) {
  await requireUser();
  return run(async () => {
    const month = parseYm(ym);
    const value = planAmount(amount);
    const id = parseId(itemId, '항목');
    await transaction((tx) => writeItemAmount(tx, id, month, value));
    refresh();
  });
}

export async function saveItem(input: {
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
}) {
  await requireUser();
  return run(async () => {
    const item = parseItemInput(input);
    const id = await transaction((tx) => writeItem(tx, item));
    refresh();
    return id;
  });
}

/** 삭제 대신 아카이브한다. 항목을 지우면 과거 달에서도 사라지기 때문이다 */
export async function archiveItem(itemId: number) {
  await requireUser();
  return run(async () => {
    await archiveItemRow(db, parseId(itemId, '항목'));
    refresh();
  });
}

/** 아카이브 되돌리기. 지운 뒤 5초 안에 누르는 '되돌리기'가 부른다 */
export async function restoreItem(itemId: number) {
  await requireUser();
  return run(async () => {
    await restoreItemRow(db, parseId(itemId, '항목'));
    refresh();
  });
}

export async function skipItemThisMonth(itemId: number, ym: string) {
  await requireUser();
  return run(async () => {
    const month = parseYm(ym);
    const id = parseId(itemId, '항목');
    await transaction((tx) => setItemSkipped(tx, id, month));
    refresh();
  });
}

export async function clearOverride(itemId: number, ym: string) {
  await requireUser();
  return run(async () => {
    const month = parseYm(ym);
    const id = parseId(itemId, '항목');
    await transaction((tx) => deleteOverride(tx, id, month));
    refresh();
  });
}

export async function saveGroup(input: {
  id: number | null;
  name: string;
  methodId: number | null;
  isVariable: boolean;
  kind: 'income' | 'expense';
}) {
  await requireUser();
  return run(async () => {
    const group = parseGroupInput(input);
    await transaction((tx) => writeGroup(tx, group));
    refresh();
  });
}

export async function archiveGroup(groupId: number) {
  await requireUser();
  return run(async () => {
    await archiveGroupRow(db, parseId(groupId, '그룹'));
    refresh();
  });
}

/** 그룹 아카이브 되돌리기 */
export async function restoreGroup(groupId: number) {
  await requireUser();
  return run(async () => {
    await restoreGroupRow(db, parseId(groupId, '그룹'));
    refresh();
  });
}

// ── 지급 수단 ───────────────────────────────────────────────

export async function saveMethod(input: { id: number | null; name: string }) {
  await requireUser();
  return run(async () => {
    const method = {
      id: input.id === null ? null : parseId(input.id, '지급 수단'),
      name: parseName(input.name, 12),
    };
    await transaction((tx) => writeMethod(tx, method));
    refresh();
  });
}

/** 쓰는 곳(그룹·기록)이 없을 때만 지운다. 이유는 lib/writes.ts의 removeMethod */
export async function deleteMethod(id: number) {
  await requireUser();
  return run(async () => {
    const methodId = parseId(id, '지급 수단');
    await transaction((tx) => removeMethod(tx, methodId));
    refresh();
  });
}

export async function moveMethod(id: number, dir: -1 | 1) {
  await requireUser();
  return run(async () => {
    const methodId = parseId(id, '지급 수단');
    await transaction((tx) => reorder(tx, 'method', methodId, dir < 0 ? -1 : 1));
    refresh();
  });
}

// ── 대출 ────────────────────────────────────────────────────

/**
 * 상환표가 없는 대출(만기일시상환)의 남은 원금과 월 이자를 고친다.
 *
 * 상환표가 있는 대출은 고치지 않는다 - 그쪽 숫자는 은행 표가 원본이고,
 * 여기서 바꾸면 표와 어긋난 값을 설명할 방법이 없다.
 */
export async function saveFlatLoan(input: { id: number; balance: number; monthly: number }) {
  await requireUser();
  return run(async () => {
    const loan = {
      id: parseId(input.id, '대출'),
      balance: nonNegativeInt(input.balance, '원금을 넣어주세요'),
      monthly: nonNegativeInt(input.monthly, '이자를 넣어주세요'),
    };
    await writeFlatLoan(db, loan);
    refresh();
  });
}

/**
 * 한 대출의 상환표 전체. 대출 화면은 이번 달 주변만 받고, '전체 보기'를 누를 때 이것을 부른다 -
 * 480회차를 매번 내려보내지 않는다.
 */
export async function fetchLoanSchedule(loanId: number) {
  await requireUser();
  return run(async () => {
    return getLoanSchedule(parseId(loanId, '대출'));
  });
}

// ── 카테고리 ────────────────────────────────────────────────

export async function saveCategory(input: { id: number | null; name: string; hidden: boolean }) {
  await requireUser();
  return run(async () => {
    const category = {
      id: input.id === null ? null : parseId(input.id, '카테고리'),
      name: parseName(input.name, 10),
      hidden: input.hidden === true,
    };
    await transaction((tx) => writeCategory(tx, category));
    refresh();
  });
}

/** 순서 이동. 이유는 lib/writes.ts의 reorder */
export async function moveCategory(id: number, dir: -1 | 1) {
  await requireUser();
  return run(async () => {
    const categoryId = parseId(id, '카테고리');
    await transaction((tx) => reorder(tx, 'category', categoryId, dir < 0 ? -1 : 1));
    refresh();
  });
}

// ── 일정 (연결 해제) ────────────────────────────────────────

/**
 * 캘린더 연결을 끊는다.
 *
 * 자격을 지우고 가져온 일정도 함께 지운다. 조회 전용이라 남겨둘 이유가 없고,
 * 개인정보처리방침에 "연결을 끊으면 가져온 일정을 지웁니다"라고 적어뒀다.
 *
 * 소스 행 자체는 아카이브로 둔다. 다시 연결할 때 이름과 색을 그대로 쓴다.
 */
export async function disconnectCalendar(id: number) {
  await requireUser();
  return run(async () => {
    const sourceId = parseId(id, '캘린더');
    await transaction((tx) => disconnectSource(tx, sourceId));
    refreshArea(SCHEDULE);
  });
}

/**
 * 캘린더 소스의 표시 이름을 바꾼다.
 *
 * 이름은 화면에 뜨는 라벨일 뿐이다. 신원은 `(provider, account)`라서 이름을 바꿔도
 * 재연결할 때 같은 줄을 찾는다. 처음 연결할 때 카카오 닉네임이 그대로 들어오는데,
 * 필터 칩에 들어갈 길이가 아니라 여기서 줄인다.
 */
export async function renameCalendar(id: number, owner: string) {
  await requireUser();
  return run(async () => {
    const name = typeof owner === 'string' ? owner.trim().slice(0, 12) : '';
    if (!name) return;
    await db.execute(`UPDATE calendar_source SET owner = ? WHERE id = ? AND book_id = ?`, [
      name,
      parseId(id, '캘린더'),
      BOOK_ID,
    ]);
    refreshArea(SCHEDULE);
  });
}

/**
 * 네이버 캘린더를 연결한다.
 *
 * 구글은 동의 화면으로 나갔다 오지만 네이버는 OAuth가 없다. CalDAV는 Basic 인증이라
 * 아이디와 비밀번호를 받아 둬야 한다.
 *
 * **앱 비밀번호를 권한다.** 2단계 인증 안에서 만드는 값이고 캘린더에만 쓰이며 따로
 * 폐기할 수 있다. 계정 비밀번호를 넣으면 우리 DB에 든 값이 메일·페이까지 여는
 * 열쇠가 되고, 여기가 뚫렸을 때 캘린더 유출로 끝나지 않는다.
 *
 * 저장하기 전에 한 번 붙어본다. 틀린 값을 넣어두면 하루 뒤 동기화에서야 알게 되고,
 * 그때는 무엇을 잘못 넣었는지 기억나지 않는다.
 */
export async function connectNaver(id: string, password: string, owner: string) {
  const who = await requireUser();
  return run(async () => {
    const account = parseText(id, 190, '아이디');
    const pw = parseText(password, 100, '앱 비밀번호');
    if (!account || !pw) throw new InputError('아이디와 앱 비밀번호를 넣어주세요');
    // 이름은 화면 라벨일 뿐이라 자른다. 비면 아이디를 쓴다
    const name =
      (typeof owner === 'string' ? [...owner.trim()].slice(0, 12).join('') : '') || account;

    // 먼저 붙어본다. 실패하면 아무것도 저장하지 않는다. 그 실패는 사용자가 고칠 일이다
    // (아이디·앱 비밀번호가 틀렸거나 CalDAV가 꺼져 있다) - 문구를 그대로 돌려준다
    try {
      await findCalendars({ id: account, password: pw });
    } catch (err) {
      throw new InputError(err instanceof Error ? err.message : '네이버에 연결하지 못했습니다');
    }

    const credential = JSON.stringify({ id: account, password: pw });
    await transaction((tx) =>
      upsertSource(tx, { provider: 'naver', account, owner: name, credential, by: who }),
    );

    refreshArea(SCHEDULE);
  });
}

// ── 서비스 ──────────────────────────────────────────────────

/**
 * 영역의 순서와 숨기기. `order`는 slug를 보이는 순서대로, `hidden`은 숨길 slug.
 * 표(lib/areas.ts)에 없는 slug는 받지 않는다. 전부 숨기면 허브에 아무것도 없으므로 막는다.
 */
export async function saveAreaPref(order: string[], hidden: string[]) {
  await requireUser();
  return run(async () => {
    const known = new Set(AREAS.map((a) => a.slug));
    if (!Array.isArray(order) || !Array.isArray(hidden)) throw new InputError('잘못된 영역입니다');
    for (const slug of [...order, ...hidden]) {
      if (typeof slug !== 'string' || !known.has(slug)) throw new InputError('잘못된 영역입니다');
    }
    if (new Set(order).size !== order.length) throw new InputError('잘못된 영역입니다');
    // order에 빠진 영역은 표의 순서로 뒤에 붙인다
    const full = [...order, ...AREAS.map((a) => a.slug).filter((s) => !order.includes(s))];
    const hide = new Set(hidden);
    if (full.every((s) => hide.has(s))) throw new InputError('영역을 하나는 남겨주세요');
    await transaction((tx) =>
      writeAreaPrefs(
        tx,
        full.map((slug) => ({ slug, hidden: hide.has(slug) })),
      ),
    );
    revalidatePath('/', 'layout');
  });
}

/** 로그아웃. 세션 쿠키를 지우고 로그인 화면으로 보낸다 */
export async function signOut() {
  await authSignOut({ redirectTo: '/login' });
}

// ── 할 일 ───────────────────────────────────────────────────

type TodoFields = {
  title: string;
  memo?: string | null;
  /** 카카오 회원번호. null = 같이 */
  assignee?: string | null;
  dueOn?: string | null;
  repeatRule?: string | null;
};

/** 할 일을 넣는다. 제목만 있으면 `같이 · 기한 없음`으로 들어간다. 새 id를 돌려준다 */
export async function addTodo(input: TodoFields) {
  const who = await requireUser();
  return run(async () => {
    const t = parseTodoInput(input, allowedIds(), today().ymd);
    const id = await transaction((tx) => addTodoRow(tx, who, t));
    refreshTodo();
    return { id };
  });
}

export async function updateTodo(input: TodoFields & { id: number }) {
  await requireUser();
  return run(async () => {
    const id = parseId(input.id, '할 일');
    const t = parseTodoInput(input, allowedIds(), today().ymd);
    await transaction((tx) => updateTodoRow(tx, id, t));
    refreshTodo();
  });
}

/**
 * 끝낸다. 반복이면 다음 회차를 같은 트랜잭션에서 만든다(lib/todo.ts의 nextDue).
 * `{ nextId, nextDue, alreadyDone }`를 돌려준다 - 토스트 `분리수거 끝 · 다음 12/5 (목)`가 nextDue를
 * 쓴다. alreadyDone이면(상대가 먼저 끝냈다) 아무것도 안 바뀌었으니 되돌리기를 띄우지 않는다.
 * 5초 되돌리기는 reopenTodo를 부른다.
 */
export async function completeTodo(id: number) {
  const who = await requireUser();
  return run(async () => {
    const todoId = parseId(id, '할 일');
    const out = await transaction((tx) => completeTodoRow(tx, todoId, who, today().ymd));
    refreshTodo();
    return out;
  });
}

/**
 * 다시 연다. `{ repeatMoved, prevDoneAt, prevDoneBy }`를 돌려준다. 뒤의 둘은 되돌리기가
 * recompleteTodo에 그대로 넘긴다. - 다음 회차를 이미 손댔으면 원래 줄은 반복 없이 열리고
 * true다(토스트 `다시 열었습니다 · 반복은 다음 회차에 있습니다`). 손대지 않았으면 그 회차를 지우고
 * 원래 줄을 반복째 연다. 이유는 lib/todo.ts의 reopenTodoRow
 */
export async function reopenTodo(id: number) {
  await requireUser();
  return run(async () => {
    const todoId = parseId(id, '할 일');
    const out = await transaction((tx) => reopenTodoRow(tx, todoId));
    refreshTodo();
    return out;
  });
}

/**
 * '다시 열기'의 되돌리기. reopenTodo가 돌려준 `prevDoneAt`·`prevDoneBy`를 넘기면 원래 끝낸
 * 시각과 사람을 그대로 되살린다(새로 끝낸 것으로 바꾸지 않는다). 반복이 원래 줄에 남아 있었으면
 * 다음 회차를 다시 만든다. `{ nextId, nextDue }`를 돌려준다.
 */
export async function recompleteTodo(id: number, prev: { doneAt: string; doneBy: string }) {
  await requireUser();
  return run(async () => {
    const todoId = parseId(id, '할 일');
    const doneAt = prev?.doneAt;
    const doneBy = prev?.doneBy;
    if (typeof doneAt !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(doneAt)) {
      throw new InputError('되돌릴 수 없습니다');
    }
    if (typeof doneBy !== 'string' || !/^[0-9A-Za-z_-]{1,32}$/.test(doneBy)) {
      throw new InputError('되돌릴 수 없습니다');
    }
    const out = await transaction((tx) =>
      recompleteTodoRow(tx, todoId, { doneAt, doneBy }, today().ymd),
    );
    refreshTodo();
    return out;
  });
}

/** 지우기는 소프트 삭제다. 5초 되돌리기가 restoreTodo로 살린다 */
export async function deleteTodo(id: number) {
  await requireUser();
  return run(async () => {
    await setTodoDeleted(db, parseId(id, '할 일'), true);
    refreshTodo();
  });
}

export async function restoreTodo(id: number) {
  await requireUser();
  return run(async () => {
    await setTodoDeleted(db, parseId(id, '할 일'), false);
    refreshTodo();
  });
}

/**
 * 구성원의 이름·색을 바꾼다(서비스 설정). 허용 목록에 있는 번호만 받는다 - 이름·색은 표시용이고
 * 누가 들어오는지는 여전히 환경변수가 정한다. 이름은 8자까지 자르고, 색은 사람색 번호(0~5)다.
 * 할 일·허브 어디에나 나오므로 전부 다시 그린다.
 */
export async function saveMember(kakaoId: string, change: { name?: string; hue?: number }) {
  await requireUser();
  return run(async () => {
    if (typeof kakaoId !== 'string' || !allowedIds().includes(kakaoId)) {
      throw new InputError('구성원을 찾을 수 없습니다');
    }
    const clean: { name?: string; hue?: number } = {};
    if (change?.name !== undefined) clean.name = parseName(change.name, MEMBER_NAME_MAX);
    if (change?.hue !== undefined) {
      const h = change.hue;
      if (!Number.isInteger(h) || h < 0 || h >= PERSON_COLORS.length)
        throw new InputError('잘못된 색입니다');
      clean.hue = h;
    }
    await transaction((tx) => writeMember(tx, kakaoId, clean));
    revalidatePath('/', 'layout');
  });
}

/** 이름만 바꾼다(서비스 설정의 이름 칸). saveMember의 한 갈래 */
export async function saveMemberName(kakaoId: string, name: string) {
  return saveMember(kakaoId, { name });
}

/** 색만 바꾼다(서비스 설정의 색 견본). saveMember의 한 갈래 */
export async function saveMemberColor(kakaoId: string, hue: number) {
  return saveMember(kakaoId, { hue });
}

// ── 읽을거리 ────────────────────────────────────────────────

function refreshReading() {
  refreshArea(READING);
}

const knownFeed = (slug: string) => !!feedBySlug(slug);

/** 구독을 더한다. `{ subscribed }` = 지금 내 구독 전부(카탈로그 순서) */
export async function subscribeFeed(slug: string) {
  const who = await requireUser();
  return run(async () => {
    const s = parseSlug(slug, knownFeed);
    const subscribed = await transaction(async (tx) => {
      await addSubscriptions(tx, who, [s]);
      return subscribedSlugs(tx, who);
    });
    refreshReading();
    return { subscribed };
  });
}

export async function unsubscribeFeed(slug: string) {
  const who = await requireUser();
  return run(async () => {
    const s = parseSlug(slug, knownFeed);
    const subscribed = await transaction(async (tx) => {
      await removeSubscription(tx, who, s);
      return subscribedSlugs(tx, who);
    });
    refreshReading();
    return { subscribed };
  });
}

/**
 * 구독을 이 목록 그대로 맞춘다. 구독 설정의 즉시 저장이 가장 새 상태 하나를 보낸다 - 실패하면 화면은
 * 서버가 마지막으로 돌려준 `subscribed`로 되돌린다.
 */
export async function saveSubscriptions(slugs: string[]) {
  const who = await requireUser();
  return run(async () => {
    const list = parseSlugList(slugs, knownFeed);
    const subscribed = await transaction(async (tx) => {
      await replaceSubscriptions(tx, who, list);
      return subscribedSlugs(tx, who);
    });
    refreshReading();
    return { subscribed };
  });
}

/** 추천 묶음을 **더한다**. 이미 고른 구독은 그대로 둔다 */
export async function applyBundle(key: string) {
  const who = await requireUser();
  return run(async () => {
    const bundle = parseBundle(key);
    const subscribed = await transaction(async (tx) => {
      await addSubscriptions(tx, who, bundleSlugs(bundle));
      return subscribedSlugs(tx, who);
    });
    refreshReading();
    return { subscribed };
  });
}

/**
 * 새로고침(지금 당장). 3시간을 기다리지 않고 내 구독을 가져오되, 10분 안에 가져온 피드와 실패해 물러나 있는 피드는 다시 받지 않는다.
 * `{ fetched, failed }` - 둘 다 0이면 방금 가져온 것이다(화면은 `방금 가져왔습니다`). 최대 12초
 */
export async function refreshReadingNow() {
  const who = await requireUser();
  return run(async () => {
    const slugs = await forceFeeds(who);
    const out = await refreshFeeds(slugs);
    if (slugs.length) refreshReading();
    return out;
  });
}

/** 보관. 5초 되돌리기는 unsaveReading */
export async function saveReading(itemId: number) {
  const who = await requireUser();
  return run(async () => {
    const id = parseId(itemId, '글');
    await transaction((tx) => saveItemRow(tx, who, id));
    refreshReading();
  });
}

/** 보관 해제(소프트). 5초 되돌리기는 restoreReading */
export async function unsaveReading(itemId: number) {
  const who = await requireUser();
  return run(async () => {
    await unsaveItemRow(db, who, parseId(itemId, '글'));
    refreshReading();
  });
}

/** 보관 해제 되돌리기. 원래 보관 시각 그대로라 보관 목록의 자리가 바뀌지 않는다 */
export async function restoreReading(itemId: number) {
  const who = await requireUser();
  return run(async () => {
    await restoreSavedRow(db, who, parseId(itemId, '글'));
    refreshReading();
  });
}

/**
 * 링크 저장. 제목은 서버가 가져온다(IP 차단 경로, 5초) - **트랜잭션 밖에서** 받은 뒤 저장한다.
 * 막힌 주소면 아무것도 저장하지 않고 `이 주소는 저장할 수 없습니다`. 시간 초과·연결 실패·HTML 아님은
 * 저장하고 제목은 주소다. `{ id, title, already }`
 */
export async function saveLink(url: string) {
  const who = await requireUser();
  return run(async () => {
    const href = parseLinkUrl(url);
    const got = await fetchTitle(href);
    // 사설·메타데이터 IP나 localhost류로 가는 주소는 저장하지도 않는다(리디렉션으로 가도 같다)
    if (got.blocked) throw new InputError('이 주소는 저장할 수 없습니다');
    const title = got.title ?? href;
    const out = await transaction((tx) => saveLinkRow(tx, who, href, [...title].slice(0, 200).join('')));
    refreshReading();
    return out;
  });
}

// ── 알림 ────────────────────────────────────────────────────

function refreshNotify() {
  revalidatePath('/settings');
  revalidatePath('/');
}

/**
 * 이 기기의 푸시 구독을 저장한다. 앱을 열 때마다 불러 맞춘다(iOS가 조용히 바꾼 구독을 흡수한다).
 * endpoint는 브라우저 회사의 푸시 서버만 받는다(lib/validate.ts의 isPushEndpoint).
 * `{ resubscribe: true }`면 푸시 서버가 죽었다고 한 구독이라 저장하지 않았다 - 화면은 그 구독을
 * `unsubscribe()`하고 새로 구독해 다시 부른다.
 */
export async function savePushSubscription(sub: unknown, label?: string) {
  const who = await requireUser();
  return run(async () => {
    const s = parsePushSubscription(sub, label);
    const out = await upsertPushSubscription(db, who, s);
    // 다시 그리지 않는다 - 셸이 앱을 열 때마다 부르므로, 재검증하면 열 때마다 허브 카드·영역 화면이 다시 돈다
    return out;
  });
}

/** 이 기기 끄기 */
export async function deletePushSubscription(endpoint: string) {
  const who = await requireUser();
  return run(async () => {
    if (typeof endpoint !== 'string' || endpoint.length > 1024) throw new InputError('잘못된 구독입니다');
    await removePushSubscription(db, who, endpoint);
    // 다시 그리지 않는다 - 설정 화면은 이 기기 상태를 클라이언트에서 정한다
  });
}

/** 알림 설정 한 줄. 줄 세운 즉시 저장 */
export async function saveNotifyPref(
  kind: string,
  pref: { enabled: boolean; atMin: number | null; days: number | null },
) {
  const who = await requireUser();
  return run(async () => {
    const k = typeof kind === 'string' ? kindByKey(kind) : undefined;
    if (!k) throw new InputError('잘못된 알림입니다');
    const p = parseNotifyPref(k.type, pref);
    await writeNotifyPref(db, who, k.key, p);
    refreshNotify();
  });
}

/**
 * 테스트 알림. 서비스 설정의 버튼은 `endpoint`를 넘겨 **누른 기기 하나로만** 보낸다. 인자가 없으면 내 기기 전부.
 * 실기기 확인용이라 기록(notification)을 남기지 않는다. 푸시 서버가 404·410이면 그 구독을 지우고
 * `구독이 만료됐습니다` - 화면은 이 기기 상태를 '연결이 끊겼습니다'로 바꾼다.
 */
export async function sendTestPush(endpoint?: string) {
  const who = await requireUser();
  return run(async () => {
    if (!vapid()) throw new InputError('이 서버에서는 알림을 보낼 수 없습니다');
    if (endpoint !== undefined && (typeof endpoint !== 'string' || endpoint.length > 1024)) {
      throw new InputError('잘못된 구독입니다');
    }
    if ((await deviceCount(who, endpoint)) === 0) throw new InputError('알림을 받을 기기가 없습니다');
    const r = await sendToPerson(
      who,
      { title: '테스트 알림', body: '알림이 잘 도착했습니다', url: '/settings', tag: 'test' },
      { ttl: 60, endpoint },
    );
    if (r.sent === 0) throw new InputError(r.gone ? '구독이 만료됐습니다. 알림을 다시 켜 주세요' : '보내지 못했습니다');
    return { sent: r.sent };
  });
}
