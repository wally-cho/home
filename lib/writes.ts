import 'server-only';
import { BOOK_ID, type Db } from './db';
import { InputError, type EntryInput, type GroupInput, type ItemInput } from './validate';
import { allowedIds } from './members';
import { budgetState, won } from './money';
import { getPlan, totalsOf } from './plan';
import { monthRange } from './month';
import { kindByKey } from './notify/kinds';
import { enqueue } from './notify/outbox';
import { prefsForKind } from './notify/prefs';

/**
 * 가계부 쓰기. DB 일만 한다 - 인증, 입력 검증, revalidatePath는 lib/actions.ts의 몫이다.
 *
 * 첫 인자는 언제나 `tx`다. 액션은 `transaction(tx => write*(tx, ...))`으로 부르고,
 * 테스트는 직접 연 커넥션을 넘긴다. `'use server'` 파일이 아니다 - 여기 있는 함수가
 * 브라우저에서 불릴 수 있는 엔드포인트가 되면 안 된다.
 *
 * 남의 book 행을 고치지 않는다. 대상 행을 `book_id`로 먼저 잠가 읽고, 없으면 조용히
 * 끝낸다(이미 지워졌거나 다른 사람이 아카이브한 경우다).
 */

// ── 생활비 기록 ─────────────────────────────────────────────

export async function writeEntry(tx: Db, who: string, e: EntryInput): Promise<number> {
  const res = await tx.execute(
    `INSERT INTO entry (book_id, category_id, method_id, amount, occurred_on, memo, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [BOOK_ID, e.categoryId, e.methodId, e.amount, e.occurredOn, e.memo, who],
  );
  return res.insertId;
}

export async function updateEntryRow(tx: Db, e: EntryInput & { id: number }): Promise<void> {
  await tx.execute(
    `UPDATE entry SET amount = ?, category_id = ?, method_id = ?, occurred_on = ?, memo = ?
      WHERE id = ? AND book_id = ? AND deleted_at IS NULL`,
    [e.amount, e.categoryId, e.methodId, e.occurredOn, e.memo, e.id, BOOK_ID],
  );
}

/**
 * 새 기록을 상대에게 알린다(`wallet.entry`). `writeEntry`와 **같은 트랜잭션 안에서** 아웃박스 줄만 넣고
 * 보내기는 커밋 뒤 `dispatchAfter`가 한다. 받는 사람(허용 목록에서 기록한 사람을 뺀 구성원) 중 그 알림을
 * 켠 사람 앞으로만 넣는다 - 켜고 끄는 것은 받는 사람의 설정이다. 고치기·지우기·되돌리기에는 부르지 않는다.
 * 넣은 줄의 id들을 돌려준다. 키가 기록 id라 같은 기록을 두 번 넣어도 사람마다 한 줄이다.
 */
export async function enqueueEntryNotice(
  tx: Db,
  who: string,
  entryId: number,
  e: EntryInput,
): Promise<(number | null)[]> {
  const kind = kindByKey('wallet.entry');
  const others = allowedIds().filter((id) => id !== who);
  if (!kind || others.length === 0) return [];
  const to = (await prefsForKind(kind, others, tx))
    .filter((p) => p.pref.enabled)
    .map((p) => p.kakaoId);
  if (to.length === 0) return [];
  const member = await tx.queryOne<{ name: string }>(
    `SELECT name FROM member WHERE book_id = ? AND kakao_id = ?`,
    [BOOK_ID, who],
  );
  const category = await tx.queryOne<{ name: string }>(
    `SELECT name FROM category WHERE id = ? AND book_id = ?`,
    [e.categoryId, BOOK_ID],
  );
  // 그 달의 남은 생활비. 같은 트랜잭션이라 방금 넣은 기록까지 센다 - 가계부 요약·허브와 같은 정의
  // (그 달 전체 기록, 예산은 계획의 유동 그룹). 트랜잭션 안이지만 바깥 요청이 아니라 DB 읽기다
  const ym = e.occurredOn.slice(0, 7);
  const [groups, spent] = await Promise.all([
    getPlan(ym, { db: tx }),
    tx.queryOne<{ s: number | null }>(
      `SELECT SUM(amount) AS s FROM entry
        WHERE book_id = ? AND deleted_at IS NULL AND occurred_on BETWEEN ? AND ?`,
      [BOOK_ID, ...monthRange(ym)],
    ),
  ]);
  const left = totalsOf(groups).budget - Number(spent?.s ?? 0);
  const body = entryNoticeBody(
    member?.name ?? '상대',
    category?.name ?? '기타',
    e.amount,
    e.memo,
    left,
  );
  const ids: (number | null)[] = [];
  for (const kakaoId of to) {
    ids.push(
      await enqueue(tx, {
        kakaoId,
        kind: kind.key,
        dedupeKey: `${kind.key}:${entryId}:${kakaoId}`,
        title: kind.label,
        body,
        url: `${kind.url}?m=${e.occurredOn.slice(0, 7)}`,
      }),
    );
  }
  return ids;
}

const ENTRY_NOTICE_MEMO = 16;
const ENTRY_NOTICE_MAX = 60;

/**
 * `가람 · 식비 8,500원 · 점심 · 18.4만 남음`. 카테고리는 `·` 앞만(기록 화면의 칩과 같다), 메모는 짧게.
 * 남은 생활비는 `budgetState`의 말(`18.4만 남음` / `49.2만 넘음`)이고 잘리지 않게 맨 뒤에 따로 붙인다
 */
export function entryNoticeBody(
  name: string,
  category: string,
  amount: number,
  memo: string | null,
  left: number,
): string {
  const clip = (s: string, n: number) => {
    const c = [...s];
    return c.length > n ? c.slice(0, n - 1).join('') + '…' : s;
  };
  const text =
    `${name} · ${category.split('·')[0]} ${won(amount)}원` +
    (memo ? ` · ${clip(memo, ENTRY_NOTICE_MEMO)}` : '');
  const tail = ` · ${budgetState(left).text}`;
  return clip(text, ENTRY_NOTICE_MAX - [...tail].length) + tail;
}

/** 삭제는 소프트 삭제다. 되돌리기가 되어야 하고, 상대가 지운 것도 복구해야 한다 */
export async function setEntryDeleted(tx: Db, id: number, deleted: boolean): Promise<void> {
  await tx.execute(
    `UPDATE entry SET deleted_at = ${deleted ? 'NOW()' : 'NULL'} WHERE id = ? AND book_id = ?`,
    [id, BOOK_ID],
  );
}

// ── 월 계획 ─────────────────────────────────────────────────

async function lockItem(tx: Db, itemId: number): Promise<boolean> {
  const row = await tx.queryOne<{ id: number }>(
    `SELECT id FROM plan_item WHERE id = ? AND book_id = ? FOR UPDATE`,
    [itemId, BOOK_ID],
  );
  return row !== null;
}

async function assertLoan(tx: Db, loanId: number | null): Promise<void> {
  if (loanId === null) return;
  const row = await tx.queryOne<{ id: number }>(
    `SELECT id FROM loan WHERE id = ? AND book_id = ?`,
    [loanId, BOOK_ID],
  );
  if (!row) throw new InputError('대출을 찾을 수 없습니다');
}

/**
 * 그 달부터 적용되는 금액. 그 달에 '이 달만' 예외가 걸려 있었다면 거둔다 -
 * 방금 한 편집이 더 나중의 뜻이다. 두 문장이 한 트랜잭션이어야 한다. 예외만 지워지면
 * 그 달 값이 사용자가 넣은 값이 아니라 이전 값으로 조용히 돌아간다.
 */
export async function writeItemAmount(
  tx: Db,
  itemId: number,
  ym: string,
  amount: number,
): Promise<void> {
  if (!(await lockItem(tx, itemId))) return;
  await tx.execute(`DELETE FROM plan_override WHERE item_id = ? AND ym = ?`, [itemId, ym]);
  await tx.execute(
    `INSERT INTO plan_amount (item_id, from_ym, amount) VALUES (?, ?, ?) AS new
       ON DUPLICATE KEY UPDATE amount = new.amount`,
    [itemId, ym, amount],
  );
}

/** 항목 저장. 새 항목이면 id를 만들어 돌려준다 */
export async function writeItem(tx: Db, input: ItemInput): Promise<number> {
  await assertLoan(tx, input.loanId);

  if (input.id === null) {
    const group = await tx.queryOne<{ id: number }>(
      `SELECT id FROM plan_group WHERE id = ? AND book_id = ? FOR UPDATE`,
      [input.groupId, BOOK_ID],
    );
    if (!group) throw new InputError('그룹을 찾을 수 없습니다');
    const next = await tx.queryOne<{ n: number }>(
      `SELECT COALESCE(MAX(sort_order), 0) + 10 AS n FROM plan_item WHERE book_id = ? AND group_id = ?`,
      [BOOK_ID, input.groupId],
    );
    const res = await tx.execute(
      `INSERT INTO plan_item
         (book_id, group_id, name, amount, pay_day, start_ym, end_ym, loan_id, accrues, memo, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        BOOK_ID,
        input.groupId,
        input.name,
        input.amount,
        input.payDay,
        input.startYm,
        input.endYm,
        input.loanId,
        input.accrues ? 1 : 0,
        input.memo,
        Number(next?.n ?? 10),
      ],
    );
    // 새 항목의 금액도 시점을 남긴다. 넣은 달부터 적용된다
    await tx.execute(`INSERT INTO plan_amount (item_id, from_ym, amount) VALUES (?, ?, ?)`, [
      res.insertId,
      input.startYm && input.startYm < input.ym ? input.startYm : input.ym,
      input.amount,
    ]);
    return res.insertId;
  }

  const id = input.id;
  if (!(await lockItem(tx, id))) return id;
  await tx.execute(
    `UPDATE plan_item
        SET name = ?, pay_day = ?, start_ym = ?, end_ym = ?, loan_id = ?, accrues = ?, memo = ?
      WHERE id = ? AND book_id = ?`,
    [
      input.name,
      input.payDay,
      input.startYm,
      input.endYm,
      input.loanId,
      input.accrues ? 1 : 0,
      input.memo,
      id,
      BOOK_ID,
    ],
  );
  if (input.onlyThisMonth) {
    await tx.execute(
      `INSERT INTO plan_override (item_id, ym, amount) VALUES (?, ?, ?) AS new
         ON DUPLICATE KEY UPDATE amount = new.amount, skipped = 0`,
      [id, input.ym, input.amount],
    );
  } else {
    // '이 달만'을 끄고 저장했으면 그 달 예외는 언제나 거둔다
    await tx.execute(`DELETE FROM plan_override WHERE item_id = ? AND ym = ?`, [id, input.ym]);
    // 금액은 바뀌었을 때만 그 달부터 적용한다. 이름·결제일만 고친 저장이 같은 금액의
    // '이 달부터' 줄을 쌓으면, 나중에 앞 달 금액을 고쳐도 이 달부터는 옛 값이 남아 버린다
    if ((await regularAmountOf(tx, id, input.ym)) !== input.amount) {
      await tx.execute(
        `INSERT INTO plan_amount (item_id, from_ym, amount) VALUES (?, ?, ?) AS new
           ON DUPLICATE KEY UPDATE amount = new.amount`,
        [id, input.ym, input.amount],
      );
    }
  }
  return id;
}

/** 그 달의 평소 금액: 그 달까지의 최신 변경값 > 최초 금액. 예외는 보지 않는다 */
async function regularAmountOf(tx: Db, itemId: number, ym: string): Promise<number> {
  const row = await tx.queryOne<{ amount: number }>(
    `SELECT COALESCE((SELECT pa.amount FROM plan_amount pa
                       WHERE pa.item_id = i.id AND pa.from_ym <= ?
                       ORDER BY pa.from_ym DESC LIMIT 1), i.amount) AS amount
       FROM plan_item i WHERE i.id = ?`,
    // 플레이스홀더 등장 순서: from_ym · item id
    [ym, itemId],
  );
  return Number(row?.amount);
}

/** 아카이브 되돌리기 */
export async function restoreItemRow(tx: Db, itemId: number): Promise<void> {
  await tx.execute(`UPDATE plan_item SET archived_at = NULL WHERE id = ? AND book_id = ?`, [
    itemId,
    BOOK_ID,
  ]);
}

export async function setItemSkipped(tx: Db, itemId: number, ym: string): Promise<void> {
  if (!(await lockItem(tx, itemId))) return;
  await tx.execute(
    `INSERT INTO plan_override (item_id, ym, skipped) VALUES (?, ?, 1)
       ON DUPLICATE KEY UPDATE skipped = 1`,
    [itemId, ym],
  );
}

export async function deleteOverride(tx: Db, itemId: number, ym: string): Promise<void> {
  if (!(await lockItem(tx, itemId))) return;
  await tx.execute(`DELETE FROM plan_override WHERE item_id = ? AND ym = ?`, [itemId, ym]);
}

/** 삭제 대신 아카이브한다. 항목을 지우면 과거 달에서도 사라지기 때문이다 */
export async function archiveItemRow(tx: Db, itemId: number): Promise<void> {
  await tx.execute(`UPDATE plan_item SET archived_at = NOW() WHERE id = ? AND book_id = ?`, [
    itemId,
    BOOK_ID,
  ]);
}

/**
 * 그룹 저장. 새 그룹이면 id를 만들어 돌려준다.
 *
 * 유동 예산 그룹은 하나뿐이다(`uk_group_variable`). 새로 지정할 때는 전부 내리고
 * 하나를 세운다 - 유니크는 문장마다 검사하므로 이 순서면 된다. 둘 사이에 실패하면
 * 유동 그룹이 0개가 되어 홈의 예산이 0이 되므로 반드시 트랜잭션 안에서 부른다.
 */
export async function writeGroup(tx: Db, input: GroupInput): Promise<number> {
  if (input.id !== null) {
    const row = await tx.queryOne<{ id: number }>(
      `SELECT id FROM plan_group WHERE id = ? AND book_id = ? FOR UPDATE`,
      [input.id, BOOK_ID],
    );
    if (!row) return input.id;
  }

  if (input.isVariable) {
    await tx.execute(`UPDATE plan_group SET is_variable = 0 WHERE book_id = ?`, [BOOK_ID]);
  }

  if (input.id !== null) {
    await tx.execute(
      `UPDATE plan_group SET name = ?, method_id = ?, is_variable = ? WHERE id = ? AND book_id = ?`,
      [input.name, input.methodId, input.isVariable ? 1 : 0, input.id, BOOK_ID],
    );
    return input.id;
  }

  const next = await tx.queryOne<{ n: number }>(
    `SELECT COALESCE(MAX(sort_order), 0) + 10 AS n FROM plan_group WHERE book_id = ?`,
    [BOOK_ID],
  );
  const res = await tx.execute(
    `INSERT INTO plan_group (book_id, kind, name, method_id, is_variable, rail, sort_order)
     VALUES (?, ?, ?, ?, ?, 'save', ?)`,
    [
      BOOK_ID,
      input.kind,
      input.name,
      input.methodId,
      input.isVariable ? 1 : 0,
      Number(next?.n ?? 10),
    ],
  );
  // 그룹만 만들면 쓸 수 없다. 이름 없는 항목 하나로 시작한다(항목 줄 하나로 그려진다).
  // 이 INSERT가 빠지면 getPlan의 JOIN에 걸리지 않아 화면에 안 보이고 아카이브도 못 한다
  await tx.execute(
    `INSERT INTO plan_item (book_id, group_id, name, amount, sort_order) VALUES (?, ?, NULL, 0, 10)`,
    [BOOK_ID, res.insertId],
  );
  return res.insertId;
}

export async function archiveGroupRow(tx: Db, groupId: number): Promise<void> {
  await tx.execute(`UPDATE plan_group SET archived_at = NOW() WHERE id = ? AND book_id = ?`, [
    groupId,
    BOOK_ID,
  ]);
}

export async function restoreGroupRow(tx: Db, groupId: number): Promise<void> {
  await tx.execute(`UPDATE plan_group SET archived_at = NULL WHERE id = ? AND book_id = ?`, [
    groupId,
    BOOK_ID,
  ]);
}

// ── 지급 수단 · 카테고리 ────────────────────────────────────

export async function writeMethod(
  tx: Db,
  input: { id: number | null; name: string },
): Promise<void> {
  if (input.id === null) {
    const next = await tx.queryOne<{ n: number }>(
      `SELECT COALESCE(MAX(sort_order), 0) + 10 AS n FROM method WHERE book_id = ?`,
      [BOOK_ID],
    );
    await tx.execute(`INSERT INTO method (book_id, name, sort_order) VALUES (?, ?, ?)`, [
      BOOK_ID,
      input.name,
      Number(next?.n ?? 10),
    ]);
  } else {
    await tx.execute(`UPDATE method SET name = ? WHERE id = ? AND book_id = ?`, [
      input.name,
      input.id,
      BOOK_ID,
    ]);
  }
}

export const METHOD_IN_USE = '이 수단을 쓰는 그룹이나 기록이 있어 지울 수 없습니다';

/**
 * 쓰는 곳이 없을 때만 지운다.
 *
 * 그룹이나 기록이 참조하고 있으면 지울 수 없다 - 카드 이름을 지우면 그 그룹이 어디서
 * 빠져나가는 돈인지 알 수 없게 된다. 소프트 삭제된 기록도 센다 - FK는 그것도 참조로 본다.
 * 그래도 남는 경쟁(세는 사이에 기록이 붙음)은 FK가 막고, 그 오류도 같은 문구로 바꾼다.
 */
export async function removeMethod(tx: Db, id: number): Promise<void> {
  const me = await tx.queryOne<{ id: number }>(
    `SELECT id FROM method WHERE id = ? AND book_id = ? FOR UPDATE`,
    [id, BOOK_ID],
  );
  if (!me) return;
  const used = await tx.queryOne<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM plan_group WHERE method_id = ?)
          + (SELECT COUNT(*) FROM entry      WHERE method_id = ?) AS n`,
    [id, id],
  );
  if (Number(used?.n ?? 0) > 0) throw new InputError(METHOD_IN_USE);
  try {
    await tx.execute(`DELETE FROM method WHERE id = ? AND book_id = ?`, [id, BOOK_ID]);
  } catch (err) {
    if ((err as { errno?: number }).errno === 1451) throw new InputError(METHOD_IN_USE);
    throw err;
  }
}

export async function writeCategory(
  tx: Db,
  input: { id: number | null; name: string; hidden: boolean },
): Promise<void> {
  if (input.id === null) {
    // 목록을 잠가 읽는다. 둘이 동시에 넣어도 같은 색·같은 순서를 받지 않는다
    const rows = await tx.query<{ sort_order: number; hue: number; hidden: 0 | 1 }>(
      `SELECT sort_order, hue, hidden_at IS NOT NULL AS hidden
         FROM category WHERE book_id = ? AND is_fallback = 0 FOR UPDATE`,
      [BOOK_ID],
    );
    const next = rows.reduce((m, r) => Math.max(m, r.sort_order), 0) + 10;
    await tx.execute(`INSERT INTO category (book_id, name, sort_order, hue) VALUES (?, ?, ?, ?)`, [
      BOOK_ID,
      input.name,
      next,
      nextHue(rows.filter((r) => !Number(r.hidden)).map((r) => r.hue)),
    ]);
    await settleHues(tx, null);
    return;
  }
  const row = await tx.queryOne<{ is_fallback: 0 | 1; was_hidden: 0 | 1 }>(
    `SELECT is_fallback, hidden_at IS NOT NULL AS was_hidden
       FROM category WHERE id = ? AND book_id = ? FOR UPDATE`,
    [input.id, BOOK_ID],
  );
  if (!row) return;
  // '기타'는 숨길 수 없다. 다른 카테고리를 숨길 때 갈 곳이 필요하다
  const hidden = row.is_fallback ? false : input.hidden;
  await tx.execute(
    `UPDATE category SET name = ?, hidden_at = ${hidden ? 'COALESCE(hidden_at, NOW())' : 'NULL'}
      WHERE id = ? AND book_id = ?`,
    [input.name, input.id, BOOK_ID],
  );
  // 숨김을 풀면 숨겨 있는 동안 다른 카테고리가 가져간 색과 겹칠 수 있다. 풀린 쪽이 비켜선다
  await settleHues(tx, Number(row.was_hidden) && !hidden ? input.id : null);
}

export interface HueRow {
  id: number;
  hue: number;
  is_fallback: 0 | 1;
  hidden: 0 | 1;
}

/**
 * 색이 어긋난 카테고리와 새 색. 행은 sort_order 순서로 받는다.
 *
 *   - '기타'(is_fallback)는 언제나 6
 *   - 보이는 카테고리끼리 겹치면 앞의 것이 남고 뒤의 것이 비켜선다. `last`(방금 숨김을 푼 것)는
 *     맨 뒤로 보내 그쪽이 비켜서게 한다 - 원래 보이던 칸의 색이 바뀌면 사용자가 헷갈린다
 *   - 기타가 아닌데 6인 것은 색을 아직 못 받은 것이다. 이 컬럼을 모르는 코드가 넣은 행이
 *     기본값 6을 받는다(되돌린 옛 이미지, `scripts/import-living.mjs`의 옛 판)
 *
 * 숨긴 카테고리끼리 겹치는 것은 그대로 둔다. 입력 격자에 안 나온다.
 */
export function hueFixes(rows: HueRow[], last: number | null): Map<number, number> {
  const out = new Map<number, number>();
  const ordered = [...rows.filter((r) => r.id !== last), ...rows.filter((r) => r.id === last)];
  const used: number[] = [];
  for (const r of ordered) {
    if (Number(r.is_fallback)) {
      if (r.hue !== 6) out.set(r.id, 6);
      continue;
    }
    if (Number(r.hidden)) continue;
    if (r.hue === 6 || used.includes(r.hue)) {
      const h = nextHue(used);
      out.set(r.id, h);
      used.push(h);
    } else used.push(r.hue);
  }
  // 숨긴 것 중 아직 색이 없는 것은 보이는 것들이 안 쓰는 색을 받는다
  for (const r of ordered) {
    if (!Number(r.is_fallback) && Number(r.hidden) && r.hue === 6) out.set(r.id, nextHue(used));
  }
  return out;
}

/** 색을 바로잡는다. 목록을 잠가 읽으므로 트랜잭션 안에서 부른다 */
async function settleHues(tx: Db, last: number | null): Promise<void> {
  const rows = await tx.query<HueRow>(
    `SELECT id, hue, is_fallback, hidden_at IS NOT NULL AS hidden
       FROM category WHERE book_id = ? ORDER BY sort_order, id FOR UPDATE`,
    [BOOK_ID],
  );
  for (const [id, hue] of hueFixes(rows, last)) {
    await tx.execute(`UPDATE category SET hue = ? WHERE id = ? AND book_id = ?`, [
      hue,
      id,
      BOOK_ID,
    ]);
  }
}

/** '기타'(6)를 뺀 색 번호. 새 카테고리는 이 중에서 받는다 */
const HUES = [0, 1, 2, 3, 4, 5, 7];

/**
 * 새 카테고리의 색. 보이는 카테고리가 아직 안 쓴 가장 작은 번호다. 다 쓰였으면
 * 가장 적게 쓰인 것 중 가장 작은 번호 - 일곱을 넘으면 겹칠 수밖에 없다.
 */
export function nextHue(used: number[]): number {
  const count = (h: number) => used.filter((u) => u === h).length;
  return HUES.reduce((best, h) => (count(h) < count(best) ? h : best), HUES[0]);
}

/**
 * 순서 이동. 목록 전체를 잠가 읽고, 배열에서 맞바꾼 뒤 10, 20, 30... 으로 다시 매긴다.
 *
 * 이웃을 `sort_order < ?`로 찾아 값을 맞바꾸던 방식은 두 행의 값이 같아지면 서로를
 * 이웃으로 못 찾아 영원히 못 옮겼다. 다시 매기면 겹친 값도 스스로 풀린다.
 * '기타'(is_fallback, 999)는 늘 맨 끝이라 대상에서 뺀다.
 */
export async function reorder(
  tx: Db,
  table: 'method' | 'category',
  id: number,
  dir: -1 | 1,
): Promise<void> {
  const only = table === 'category' ? 'AND is_fallback = 0' : '';
  const rows = await tx.query<{ id: number; sort_order: number }>(
    `SELECT id, sort_order FROM ${table} WHERE book_id = ? ${only} ORDER BY sort_order, id FOR UPDATE`,
    [BOOK_ID],
  );
  const i = rows.findIndex((r) => r.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= rows.length) return;
  [rows[i], rows[j]] = [rows[j], rows[i]];
  for (let k = 0; k < rows.length; k++) {
    const want = (k + 1) * 10;
    if (rows[k].sort_order === want) continue;
    await tx.execute(`UPDATE ${table} SET sort_order = ? WHERE id = ? AND book_id = ?`, [
      want,
      rows[k].id,
      BOOK_ID,
    ]);
  }
}

// ── 대출 ────────────────────────────────────────────────────

/**
 * 상환표가 없는 대출(만기일시상환)의 남은 원금과 월 이자.
 * 상환표가 있는 대출은 고치지 않는다 - 그쪽 숫자는 은행 표가 원본이다.
 */
export async function writeFlatLoan(
  tx: Db,
  input: { id: number; balance: number; monthly: number },
): Promise<void> {
  await tx.execute(
    `UPDATE loan SET balance = ?, monthly = ?
      WHERE id = ? AND book_id = ?
        AND NOT EXISTS (SELECT 1 FROM loan_schedule s WHERE s.loan_id = loan.id)`,
    [input.balance, input.monthly, input.id, BOOK_ID],
  );
}

// ── 서비스 ──────────────────────────────────────────────────

/** 영역 순서·숨기기를 통째로 갈아끼운다. 목록 순서가 곧 sort_order다 */
export async function writeAreaPrefs(
  tx: Db,
  prefs: { slug: string; hidden: boolean }[],
): Promise<void> {
  await tx.execute(`DELETE FROM area_pref WHERE book_id = ?`, [BOOK_ID]);
  if (prefs.length === 0) return;
  await tx.insertMany(
    `INSERT INTO area_pref (book_id, slug, sort_order, hidden) VALUES ?`,
    prefs.map((p, i) => [BOOK_ID, p.slug, (i + 1) * 10, p.hidden ? 1 : 0]),
  );
}
