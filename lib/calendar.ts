import 'server-only';
import { db, transaction, BOOK_ID, type Db } from './db';
import { monthRange } from './month';
import { fetchEvents, type CalDavAuth } from './caldav';

/**
 * 일정 영역. 부부 각자의 캘린더를 끌어와 한 곳에서 본다.
 *
 * **조회만 한다.** 여기서 만들거나 고치지 않는다. 원본은 각자의 구글·네이버에 있고
 * 이 파일이 하는 일은 그것을 그대로 비추는 것뿐이다.
 *
 * **배치를 만들지 않는다.** 크론을 새로 붙이는 대신 화면을 열 때 마지막 동기화가
 * 24시간을 넘었으면 그때 가져온다. 부부 둘이 하루에 한 번은 여는 화면이라 결과는
 * 같고 인프라가 늘지 않는다. 새로고침 버튼이 곧 '지금 당장' 경로다.
 */

export const SYNC_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * 사람을 구분하는 색. 연결한 순서대로 배정한다.
 *
 * 연두와 빨강을 넣지 않는다 - 그 둘은 조작과 지출이 이미 쓰고 있어서, 정보에 또 쓰면
 * 무엇이 버튼인지 구분이 안 된다.
 *
 * 달력 칸의 6px 점으로 구분돼야 한다. 그래서 디자인 토큰의 카테고리 글자색(c2 파랑 · c5 자주 ·
 * c3 청록 · c1 호박)을 그대로 쓴다 - 흰 바탕 대비 6.1~7.0, 캔버스(#F3F4F6) 대비 5.5~6.4라 비텍스트
 * 그래픽 기준(3:1)을 넉넉히 넘는다. 옛 색(#c98ba0 분홍 등)은 2.4~3.2라 점으로 찍으면 회색과
 * 구분이 안 됐다. 순서는 옛 색과 같은 계열이다(파랑 → 분홍 → 초록 → 금색). 020이 그 순서로 옮겼다
 */
export const CAL_COLORS = ['#2a5ba0', '#9c2d69', '#146b74', '#8f5400'];

export type Provider = 'google' | 'naver';

export interface SourceRow {
  id: number;
  owner: string;
  provider: Provider;
  account: string | null;
  color: string;
  synced_at: string | null;
  /** 어느 해를 채웠는가. 다른 해를 보면 그 해로 다시 가져온다 */
  synced_year: string | null;
  sync_error: string | null;
  /** 자격이 들어 있는가. 값 자체는 화면으로 내보내지 않는다 */
  connected: 0 | 1;
  /**
   * 화면이 구분하는 세 상태. 컬럼이 아니라 읽을 때 정한다.
   *   ok           자격이 있고 마지막 동기화에 오류가 없다
   *   error        자격은 있는데 마지막 동기화가 실패했거나 못 편 반복이 있다(`sync_error`)
   *   disconnected 자격이 없다. 아카이브하지 않은 채 자격만 빠진 줄이라 옛 일정이 남아 있을 수 있다
   * 끊긴 소스도 목록에 나온다 - 그 일정은 달력에 찍히는데 범례에서만 사라지면 누구 것인지 모른다
   */
  status: SourceStatus;
}

export type SourceStatus = 'ok' | 'error' | 'disconnected';

export interface EventRow {
  id: number;
  source_id: number;
  owner: string;
  color: string;
  title: string;
  starts_on: string;
  ends_on: string;
  /** 종일 일정이면 null */
  starts_at: string | null;
  ends_at: string | null;
  location: string | null;
}

/** 연결 목록. 자격은 있는지 여부만 내보낸다 */
export async function getSources(d: Db = db): Promise<SourceRow[]> {
  return d.query<SourceRow>(
    // synced_at은 UTC 문자열('YYYY-MM-DD HH:MM:SS')로 내보낸다. 그대로 읽으면 mysql2가 Date로
    // 주고, 그것을 문자열로 다루던 needsSync가 컨테이너 TZ(Asia/Seoul)에서 9시간 늦게 읽어
    // '24시간마다'가 33시간마다가 됐다. 세션이 +00:00이라 저장값이 곧 UTC다
    `SELECT id, owner, provider, account, color,
            DATE_FORMAT(synced_at, '%Y-%m-%d %H:%i:%s') AS synced_at, synced_year, sync_error,
            (credential IS NOT NULL) AS connected,
            CASE WHEN credential IS NULL THEN 'disconnected'
                 WHEN sync_error IS NOT NULL THEN 'error'
                 ELSE 'ok' END AS status
       FROM calendar_source
      WHERE book_id = ? AND archived_at IS NULL
      ORDER BY sort_order, id`,
    [BOOK_ID],
  );
}

/**
 * 그 달에 걸치는 일정.
 *
 * 시작일이 그 달 이전이어도 끝일이 그 달 안이면 나와야 한다 - 여러 날에 걸친
 * 여행이 그렇다. 그래서 `starts_on <= 말일 AND ends_on >= 1일` 로 겹침을 본다.
 */
export async function getEvents(ym: string, d: Db = db): Promise<EventRow[]> {
  const [from, to] = monthRange(ym);
  return d.query<EventRow>(
    `SELECT e.id, e.source_id, s.owner, s.color, e.title,
            e.starts_on, e.ends_on, e.starts_at, e.ends_at, e.location
       FROM calendar_event e
       JOIN calendar_source s ON s.id = e.source_id
      WHERE s.book_id = ? AND s.archived_at IS NULL
        AND e.starts_on <= ? AND e.ends_on >= ?
      ORDER BY e.starts_on, e.starts_at IS NULL DESC, e.starts_at, e.id`,
    [BOOK_ID, to, from],
  );
}

/**
 * 날짜별로 흩어 놓는다. 여러 날짜에 걸친 일정은 걸치는 날마다 들어간다.
 *
 * 격자의 각 칸이 "그날 무엇이 있나"를 물으므로 시작일에만 넣으면 여행 중간 날이 빈다.
 */
export function byDayOf(events: EventRow[], ym: string): Map<number, EventRow[]> {
  const [from, to] = monthRange(ym);
  const m = new Map<number, EventRow[]>();
  for (const e of events) {
    const s = e.starts_on < from ? from : e.starts_on;
    const t = e.ends_on > to ? to : e.ends_on;
    for (let d = Number(s.slice(8, 10)); d <= Number(t.slice(8, 10)); d++) {
      const list = m.get(d);
      if (list) list.push(e);
      else m.set(d, [e]);
    }
  }
  return m;
}

/**
 * 화면을 열 때 다시 가져와야 하는가.
 *
 * 두 경우다 - 24시간이 지났거나, **채워둔 두 해 밖을 보고 있거나.** 뒤쪽이 없으면
 * 해를 넘겼을 때 옛 해의 일정을 그대로 보여준다. `synced_at`만으로는 알 수 없다.
 */
export function needsSync(sources: SourceRow[], year: string): boolean {
  const now = Date.now();
  return sources.some((s) => {
    if (s.connected !== 1) return false;
    if (!s.synced_at || !s.synced_year) return true;
    if (!coveredBy(s.synced_year, year)) return true;
    return now - new Date(s.synced_at + 'Z').getTime() > SYNC_AFTER_MS;
  });
}

/**
 * 한 번에 **두 해**를 채운다. 보는 해와 그다음 해다.
 *
 * 한 해만 채우면 12월에 다음 달을 볼 때 비고, 해가 바뀌는 순간 통째로 빈다.
 * 두 해면 어느 쪽으로 넘겨도 이미 들어 있다.
 *
 * `synced_year`에는 앞의 해를 적는다. 그 값이 곧 "여기부터 두 해를 채웠다"는 뜻이다.
 */
export function yearWindow(ym: string): { year: string; fromYm: string; toYm: string } {
  const year = ym.slice(0, 4);
  return { year, fromYm: `${year}-01`, toYm: `${Number(year) + 1}-12` };
}

/** 채워둔 두 해 안에 드는가 */
function coveredBy(syncedYear: string, viewing: string): boolean {
  const base = Number(syncedYear);
  const y = Number(viewing);
  return y === base || y === base + 1;
}

/**
 * 한 번에 넣는다.
 *
 * 한 건씩 넣으면 왕복이 건수만큼 생긴다. 두 해치면 800건이 넘어서, 가져오는 데
 * 1초도 안 걸리는 일이 넣는 데 10초가 된다. 이 동기화는 화면 렌더 안에서 돌기
 * 때문에 그 시간이 그대로 흰 화면이 된다.
 */
const INSERT_CHUNK = 200;

export interface NewEvent {
  uid: string;
  title: string;
  starts_on: string;
  ends_on: string;
  starts_at: string | null;
  ends_at: string | null;
  location: string | null;
}

/**
 * 한 소스의 일정을 통째로 갈아끼우고 동기화 시각을 적는다. 트랜잭션 안에서 부른다.
 *
 * 그 소스의 것을 **전부** 지우고 다시 넣는다. 창 안만 지우면 다른 해를 봤던 흔적이
 * 남는다 - 달력을 밀어 2029년까지 갔다가 돌아오면 2029·2030이 그대로 쌓인다. 우리가
 * 보여주는 것은 언제나 방금 채운 두 해뿐이라 그 밖은 쓰레기고, 남겨두면 원본에서 지운
 * 일정이 거기 살아 있다.
 *
 * 트랜잭션이라 지우고 넣는 사이에 상대가 화면을 열어도 빈 달력을 보지 않는다. 둘이
 * 같은 분에 열어 동기화가 겹치면 뒤의 것이 앞의 잠금을 기다렸다가 통째로 갈아끼운다.
 *
 * 여러 행 INSERT는 텍스트 프로토콜(`insertMany`)로 보낸다. 준비된 문장으로 보내면
 * 마지막 청크의 행 수마다 다른 SQL이 서버에 쌓인다. 같은 uid가 한 번에 두 번 올 수
 * 있어(네이버의 다중 VEVENT) `ON DUPLICATE KEY UPDATE`를 둔다.
 */
export async function replaceEvents(
  tx: Db,
  sourceId: number,
  events: NewEvent[],
  year: string,
  syncError: string | null,
): Promise<void> {
  await tx.execute(`DELETE FROM calendar_event WHERE source_id = ?`, [sourceId]);

  for (let i = 0; i < events.length; i += INSERT_CHUNK) {
    const rows = events.slice(i, i + INSERT_CHUNK).map((e) => [
      sourceId,
      e.uid,
      e.title,
      e.starts_on,
      // 끝이 시작보다 앞서는 일정 하나가 동기화 전체를 막지 않게 여기서 맞춘다
      e.ends_on < e.starts_on ? e.starts_on : e.ends_on,
      e.starts_at,
      e.ends_at,
      e.location,
    ]);
    await tx.insertMany(
      `INSERT INTO calendar_event
         (source_id, uid, title, starts_on, ends_on, starts_at, ends_at, location)
       VALUES ? AS new
       ON DUPLICATE KEY UPDATE
         title = new.title, starts_on = new.starts_on, ends_on = new.ends_on,
         starts_at = new.starts_at, ends_at = new.ends_at, location = new.location`,
      rows,
    );
  }

  await tx.execute(
    `UPDATE calendar_source SET synced_at = UTC_TIMESTAMP(), synced_year = ?, sync_error = ?
      WHERE id = ?`,
    [year, syncError, sourceId],
  );
}

/**
 * 연결을 끊는다. 자격을 지우고 가져온 일정도 함께 지운다. 소스 행은 아카이브로 둔다 -
 * 다시 연결할 때 이름과 색을 그대로 쓴다. 이 book의 소스가 아니면 아무것도 지우지 않는다.
 */
export async function disconnectSource(tx: Db, id: number): Promise<void> {
  await tx.execute(
    `DELETE e FROM calendar_event e JOIN calendar_source s ON s.id = e.source_id
      WHERE s.id = ? AND s.book_id = ?`,
    [id, BOOK_ID],
  );
  await tx.execute(
    `UPDATE calendar_source
        SET credential = NULL, account = NULL, synced_at = NULL, sync_error = NULL,
            archived_at = UTC_TIMESTAMP()
      WHERE id = ? AND book_id = ?`,
    [id, BOOK_ID],
  );
}

/**
 * 연결을 저장한다. 소스의 신원은 `(provider, account)`다 - 어느 서비스의 어느 계정인가.
 *
 * 계정을 못 읽었으면(구글이 계정을 안 알려준 경우) 이름으로 찾는다. 그때는 새로 만들기보다
 * 옛 줄을 살리는 쪽이 낫다. 이미 있으면 이름은 덮어쓰지 않는다 - 설정에서 고쳐둔 것이
 * 재연결로 되돌아가면 안 된다. 새 줄의 색은 연결한 순서대로 준다.
 */
export async function upsertSource(
  tx: Db,
  s: { provider: Provider; account: string | null; owner: string; credential: string },
): Promise<number> {
  const existing = s.account
    ? await tx.queryOne<{ id: number }>(
        `SELECT id FROM calendar_source WHERE book_id = ? AND provider = ? AND account = ? FOR UPDATE`,
        [BOOK_ID, s.provider, s.account],
      )
    : await tx.queryOne<{ id: number }>(
        `SELECT id FROM calendar_source WHERE book_id = ? AND provider = ? AND owner = ? FOR UPDATE`,
        [BOOK_ID, s.provider, s.owner],
      );

  if (existing) {
    await tx.execute(
      `UPDATE calendar_source
          SET credential = ?, account = ?, archived_at = NULL, sync_error = NULL, synced_at = NULL
        WHERE id = ?`,
      [s.credential, s.account, existing.id],
    );
    return existing.id;
  }

  const n = await tx.queryOne<{ c: number }>(
    `SELECT COUNT(*) AS c FROM calendar_source WHERE book_id = ?`,
    [BOOK_ID],
  );
  const i = Number(n?.c ?? 0);
  const res = await tx.execute(
    `INSERT INTO calendar_source (book_id, owner, provider, account, credential, color, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      BOOK_ID,
      s.owner,
      s.provider,
      s.account,
      s.credential,
      CAL_COLORS[i % CAL_COLORS.length],
      i * 10,
    ],
  );
  return res.insertId;
}

/* ── 구글에서 가져오기 ────────────────────────────────────── */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

/** refresh token으로 access token을 받는다. 이 토큰은 저장하지 않는다 - 한 번 쓰고 버린다 */
async function accessTokenOf(refresh: string): Promise<string> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      refresh_token: refresh,
      grant_type: 'refresh_token',
    }),
  });
  const json = (await res.json()) as { access_token?: string; error_description?: string };
  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description ?? `토큰 갱신 실패 (${res.status})`);
  }
  return json.access_token;
}

interface GoogleEvent {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
}

/**
 * 구글이 주는 시각을 우리 컬럼으로 옮긴다.
 *
 * 종일 일정은 `date`로 오고 **끝 날짜가 하루 뒤**다(9월 6일 하루짜리면 end=9월 7일).
 * 그대로 넣으면 격자에서 하루가 더 칠해진다. 그래서 하루를 뺀다.
 */
function toRow(g: GoogleEvent) {
  if (g.start?.date) {
    const end = new Date(`${g.end?.date ?? g.start.date}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() - 1);
    const ends = end.toISOString().slice(0, 10);
    return {
      starts_on: g.start.date,
      ends_on: ends < g.start.date ? g.start.date : ends,
      starts_at: null,
      ends_at: null,
    };
  }
  // 시각이 있는 일정. 구글이 KST 오프셋을 붙여 주므로 앞의 날짜·시각을 그대로 쓴다
  const s = g.start?.dateTime ?? '';
  const e = g.end?.dateTime ?? s;
  return {
    starts_on: s.slice(0, 10),
    ends_on: e.slice(0, 10),
    starts_at: s.slice(11, 19),
    ends_at: e.slice(11, 19),
  };
}

/**
 * 한 소스를 그 기간만큼 다시 가져온다.
 *
 * 반복 일정은 `singleEvents=true`로 구글이 펼쳐서 준다. 우리가 RRULE을 해석하지
 * 않는다 - 예외 규칙(그 주만 옮김, 그 회만 취소)에서 원본과 어긋나고 그 차이를
 * 설명할 방법이 없다. 상환표를 계산하지 않는 것과 같은 이유다.
 *
 * 가져온 기간은 통째로 갈아끼운다. 조회 전용이라 병합할 이유가 없고, 원본에서
 * 지운 일정이 우리 쪽에 남는 것이 제일 나쁘다.
 */
export async function syncSource(source: SourceRow, year: string) {
  const row = await db.query<{ credential: string | null }>(
    `SELECT credential FROM calendar_source WHERE id = ? AND book_id = ?`,
    [source.id, BOOK_ID],
  );
  const refresh = row[0]?.credential;
  if (!refresh) return;

  const [from] = monthRange(`${year}-01`);
  const [, to] = monthRange(`${Number(year) + 1}-12`);

  try {
    if (source.provider === 'naver') {
      await syncNaver(source, refresh, from, to, year);
      return;
    }
    const token = await accessTokenOf(refresh);

    const events: GoogleEvent[] = [];
    let pageToken: string | undefined;
    do {
      const url = new URL(EVENTS_URL);
      url.searchParams.set('timeMin', `${from}T00:00:00+09:00`);
      url.searchParams.set('timeMax', `${to}T23:59:59+09:00`);
      url.searchParams.set('singleEvents', 'true');
      url.searchParams.set('orderBy', 'startTime');
      url.searchParams.set('maxResults', '250');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`일정을 못 받았습니다 (${res.status})`);
      const json = (await res.json()) as { items?: GoogleEvent[]; nextPageToken?: string };
      events.push(...(json.items ?? []));
      pageToken = json.nextPageToken;
    } while (pageToken);

    const rows: NewEvent[] = [];
    for (const g of events) {
      if (g.status === 'cancelled') continue;
      const t = toRow(g);
      if (!t.starts_on) continue;
      rows.push({
        uid: g.id.slice(0, 190),
        title: (g.summary ?? '제목 없음').slice(0, 120),
        starts_on: t.starts_on,
        ends_on: t.ends_on,
        starts_at: t.starts_at,
        ends_at: t.ends_at,
        location: g.location ? g.location.slice(0, 120) : null,
      });
    }
    // 받아온 뒤에 트랜잭션을 연다. fetch 동안 커넥션을 붙잡지 않는다
    await transaction((tx) => replaceEvents(tx, source.id, rows, year, null));
  } catch (err) {
    // 조용히 옛 일정을 보여주지 않는다. 화면에 그대로 띄운다.
    // 롤백된 뒤에 적어야 하므로 트랜잭션 밖의 한 문장이다
    const msg = err instanceof Error ? err.message : '알 수 없는 오류';
    await db.execute(`UPDATE calendar_source SET sync_error = ? WHERE id = ? AND book_id = ?`, [
      msg.slice(0, 200),
      source.id,
      BOOK_ID,
    ]);
  }
}

/**
 * 네이버는 CalDAV다. `credential`에 아이디와 앱 비밀번호가 JSON으로 들어 있다.
 *
 * 구글과 다른 점이 둘 있다.
 *   - 반복을 서버가 안 펼친다. 생일·기념일이 쓰는 `매년 m월 d일`만 우리가 펴고
 *     나머지는 손대지 않는다(`lib/caldav.ts`의 `expandInWindow`)
 *   - 한 파일에 여러 일정을 담아 보내서 기간 밖이 딸려 온다. 우리가 거른다
 */
async function syncNaver(
  source: SourceRow,
  credential: string,
  from: string,
  to: string,
  year: string,
) {
  const auth = JSON.parse(credential) as CalDavAuth;
  const { events, unexpanded } = await fetchEvents(auth, from, to);

  // 우리가 못 편 반복이 남아 있으면 그대로 말한다. 조용히 빠뜨리지 않는다
  const note =
    unexpanded > 0
      ? `반복 일정 ${unexpanded}건은 못 펼쳤습니다 - 매년 같은 날 말고 다른 규칙입니다`
      : null;

  await transaction((tx) =>
    replaceEvents(
      tx,
      source.id,
      events.map((e) => ({
        uid: e.uid,
        title: e.title,
        starts_on: e.starts_on,
        ends_on: e.ends_on,
        starts_at: e.starts_at,
        ends_at: e.ends_at,
        location: e.location,
      })),
      year,
      note,
    ),
  );
}

/** 보는 해와 그다음 해를 가져온다. 어느 쪽으로 넘겨도 이미 들어 있다 */
export async function syncAll(sources: SourceRow[], year: string) {
  for (const s of sources) {
    if (s.connected === 1) await syncSource(s, year);
  }
}
