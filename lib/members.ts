import 'server-only';
import { cache } from 'react';
import { db, BOOK_ID, type Db } from './db';
import { nextPersonHue } from './people';

/**
 * 구성원 - 카카오 회원번호에 붙는 이름과 색. **표시용이다.**
 *
 * 누가 들어오는지는 환경변수 ALLOWED_KAKAO_IDS가 정한다(`auth.ts`). 줄은 **로그인할 때**
 * 카카오 닉네임으로 만든다(`ensureMember`, auth.ts의 signIn). 그 전에 화면이 읽으면 허용 목록에
 * 있는데 줄이 없는 사람을 '구성원 N'으로 만든다 - 리포가 public이라 실제 번호를 시드로 넣을 수
 * 없고, 번호는 이 앱으로 로그인해야 알 수 있다. 이름과 색은 서비스 설정에서 고친다.
 * 목록에서 빠진 사람의 줄은 지우지 않고 돌려주지만 않는다(그 사람이 맡았던 할 일의 이름이
 * 사라지지 않게 `memberRows`는 계속 읽는다).
 */

export interface MemberRow {
  kakao_id: string;
  name: string;
  /** 사람색 번호 0~5 (lib/people.ts의 PERSON_COLORS) */
  hue: number;
  sort_order: number;
}

/** 이름은 화면에서 8자까지다(칩·점 옆에 들어가는 길이) */
export const MEMBER_NAME_MAX = 8;

/** 허용 목록의 회원번호들(순서 그대로). `*`(전체 개방)는 사람이 아니므로 뺀다 */
export function allowedIds(env: string | undefined = process.env.ALLOWED_KAKAO_IDS): string[] {
  return [...new Set((env ?? '').split(',').map((s) => s.trim()))].filter((s) => s && s !== '*');
}

function loadMembers(d: Db): Promise<MemberRow[]> {
  return d.query<MemberRow>(
    `SELECT kakao_id, name, hue, sort_order FROM member WHERE book_id = ? ORDER BY sort_order, kakao_id`,
    [BOOK_ID],
  );
}

/** 카카오가 닉네임을 안 줬을 때 auth.ts가 넣는 값. 이름으로 쓰지 않는다 */
const NO_NICKNAME = '이름없음';

/**
 * 줄을 만들거나 닉네임으로 바꾼다.
 *
 *   - 줄이 없으면 닉네임(없으면 '구성원 N')으로 만든다. 색은 아직 아무도 안 쓴 첫 사람색이다
 *   - 줄이 있고 사람이 이름을 고친 적이 없으면(name_set = 0) 닉네임으로 바꾼다 - '구성원 N'
 *     자리표시도, 바뀐 카카오 닉네임도 따라간다
 *   - 설정에서 고친 이름(name_set = 1)은 절대 덮어쓰지 않는다
 *
 * INSERT IGNORE·조건 붙은 UPDATE라 둘이 동시에 들어와도 한 줄만 생기고, 이미 같으면 쓰지 않는다.
 */
export async function ensureMember(kakaoId: string, nickname: string, d: Db = db): Promise<void> {
  const nick =
    nickname.trim() === NO_NICKNAME ? '' : [...nickname.trim()].slice(0, MEMBER_NAME_MAX).join('');
  const rows = await loadMembers(d);
  const mine = rows.find((r) => r.kakao_id === kakaoId);
  if (mine) {
    if (nick && mine.name !== nick) {
      await d.execute(
        `UPDATE member SET name = ? WHERE book_id = ? AND kakao_id = ? AND name_set = 0`,
        [nick, BOOK_ID, kakaoId],
      );
    }
    return;
  }
  const ids = allowedIds();
  const at = ids.indexOf(kakaoId);
  const place = at < 0 ? ids.length + rows.length : at;
  await d.execute(
    `INSERT IGNORE INTO member (book_id, kakao_id, name, hue, sort_order) VALUES (?, ?, ?, ?, ?)`,
    [
      BOOK_ID,
      kakaoId,
      nick || `구성원 ${place + 1}`,
      nextPersonHue(rows.map((r) => r.hue)),
      (place + 1) * 10,
    ],
  );
}

/**
 * 구성원 목록(허용 목록 순서). 아직 로그인하지 않아 줄이 없는 사람은 '구성원 N'으로 만들고
 * 돌려준다. 다음부터는 아무것도 쓰지 않는다.
 */
export async function getMembers(d: Db = db): Promise<MemberRow[]> {
  const ids = allowedIds();
  if (ids.length === 0) return [];
  let rows = await loadMembers(d);
  const missing = ids.filter((id) => !rows.some((r) => r.kakao_id === id));
  if (missing.length > 0) {
    for (const id of missing) await ensureMember(id, '', d);
    rows = await loadMembers(d);
  }
  return ids.map((id) => rows.find((r) => r.kakao_id === id)).filter((r): r is MemberRow => !!r);
}

/**
 * 요청 안에서 한 번만 읽는다. 레이아웃·페이지·허브가 각자 불러도 같다.
 *
 * 읽기 전에 **보는 사람의 닉네임**을 세션에서 가져와 그 사람 줄에 반영한다. 둘 다 이미 세션이
 * 있어 로그인 콜백이 한동안 안 돌기 때문이다 - 그러지 않으면 화면이 먼저 만든 '구성원 1·2'가
 * 그대로 남는다. 실패해도 목록은 그대로 읽는다(이름은 다음 요청에 들어간다).
 */
export const getMembersCached = cache(async () => {
  await syncViewer();
  return getMembers();
});

async function syncViewer(): Promise<void> {
  try {
    // auth는 여기서 불러온다. 이 파일은 테스트와 스크립트에서도 읽히고 auth.ts는 이 파일을 부른다
    const { auth, isAllowed } = await import('@/auth');
    const session = await auth();
    const id = session?.user?.kakaoId;
    const name = session?.user?.name;
    if (id && name && isAllowed(id)) await ensureMember(id, name);
  } catch (err) {
    console.warn('[members] 보는 사람 닉네임을 반영하지 못했습니다', err);
  }
}

/** 구성원 줄 전부(허용 목록에서 빠진 사람 포함), sort_order 순. **읽기만 한다** - 허브가 부른다 */
export function memberRows(d: Db = db): Promise<MemberRow[]> {
  return loadMembers(d);
}

/** 이름·색 바꾸기. 줄이 없으면 먼저 만든다. 허용 목록 검증은 액션이 한다 */
export async function writeMember(
  tx: Db,
  kakaoId: string,
  change: { name?: string; hue?: number },
): Promise<void> {
  await ensureMember(kakaoId, '', tx);
  if (change.name !== undefined) {
    // 사람이 고친 이름이다. 다음부터 닉네임으로 덮어쓰지 않는다
    await tx.execute(
      `UPDATE member SET name = ?, name_set = 1 WHERE book_id = ? AND kakao_id = ?`,
      [change.name, BOOK_ID, kakaoId],
    );
  }
  if (change.hue !== undefined) {
    await tx.execute(`UPDATE member SET hue = ? WHERE book_id = ? AND kakao_id = ?`, [
      change.hue,
      BOOK_ID,
      kakaoId,
    ]);
  }
}
