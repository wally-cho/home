import 'server-only';
import { db, BOOK_ID, type Db } from './db';
import { getPlan, getUpcoming, totalsOf } from './plan';
import { getSources } from './calendar';
import { budgetState, man1, won } from './money';
import { monthRange } from './month';

/**
 * 허브(`/`) 카드의 상태 한 줄. **서버 전용이다** - `lib/areas.ts`는 클라이언트도 읽으므로
 * DB 코드를 거기 섞지 않고 여기 둔다.
 *
 * 요약 함수는 **읽기만** 한다. 일정 요약은 동기화를 돌리지 않는다(동기화는 일정 화면을
 * 열 때다). 허브는 영역마다 동시에 부르고 1.5초를 넘거나 실패한 카드만 `불러오지 못했습니다`로
 * 바꾼다 - 한 영역이 허브 전체를 막지 않는다.
 */

export type AreaSummary = {
  /** 카드의 큰 줄. 결론 하나 - '생활비 18.4만 남음', '오늘 일정 2건' */
  headline: string;
  /** 큰 줄의 색. neg = 넘음·실패, muted = 아직 없음 */
  tone: 'ok' | 'neg' | 'muted';
  /** 보조 줄 0~2개. 각 30자 이내 */
  lines: string[];
  /** 경고 한 줄('나래 연결 끊김'). 있으면 화면이 neg 색 글자로 보조 줄 아래에 둔다 */
  alert?: string;
  /** 카드를 눌렀을 때 갈 곳. 없으면 그 영역의 첫 탭 */
  href?: string;
};

export type HubContext = {
  /** 오늘(KST). 테스트가 고정하려고 받는다 */
  now?: Date;
  db?: Db;
};

export type Summarizer = (ctx?: HubContext) => Promise<AreaSummary>;

/** KST 날짜와 시각. today()와 같은 기준이지만 시계를 받는다 */
function kst(now: Date): { ymd: string; ym: string; d: number; hm: string } {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  const ymd = `${v('year')}-${v('month')}-${v('day')}`;
  return { ymd, ym: ymd.slice(0, 7), d: Number(v('day')), hm: `${v('hour')}:${v('minute')}` };
}

function nextDay(ymd: string): string {
  const t = new Date(`${ymd}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

/**
 * 가계부 카드.
 *   큰 줄  `생활비 18.4만 남음`(ok) / `생활비 23.7만 넘음`(neg) / `예산을 정하지 않았습니다`(muted)
 *   보조 1 `오늘 −17,300 · 2건` 또는 `오늘 기록 없음`
 *   보조 2 오늘·내일 결제 예정이 있을 때만 `내일 결제 1건 · 1.4만`
 */
export const walletSummary: Summarizer = async (ctx = {}) => {
  const d = ctx.db ?? db;
  const t = kst(ctx.now ?? new Date());
  const tomorrow = nextDay(t.ymd);

  // 결제 예정은 달을 넘는다 - 오늘이 말일이면 내일은 다음 달 계획으로 푼다(getUpcoming)
  const [groups, upcoming, month, day] = await Promise.all([
    getPlan(t.ym, { db: d }),
    getUpcoming(t.ymd, 1, d),
    // 남은 돈은 가계부 홈과 같은 정의다 - 그 달 전체의 기록. 날짜를 앞으로 잡아 미리 넣은
    // 지출도 센다. 두 화면이 같은 결론을 다른 숫자로 말하면 어느 쪽을 믿을지 모른다
    d.queryOne<{ s: number | null }>(
      `SELECT SUM(amount) AS s FROM entry
        WHERE book_id = ? AND deleted_at IS NULL AND occurred_on BETWEEN ? AND ?`,
      [BOOK_ID, ...monthRange(t.ym)],
    ),
    d.queryOne<{ s: number | null; n: number }>(
      `SELECT SUM(amount) AS s, COUNT(*) AS n FROM entry
        WHERE book_id = ? AND deleted_at IS NULL AND occurred_on = ?`,
      [BOOK_ID, t.ymd],
    ),
  ]);
  const sumOf = (ymd: string) => {
    const list = upcoming.filter((u) => u.ymd === ymd);
    return { n: list.length, sum: list.reduce((a, u) => a + u.amount, 0) };
  };
  const dueToday = sumOf(t.ymd);
  const dueTomorrow = sumOf(tomorrow);

  const { budget } = totalsOf(groups);
  const left = budget - Number(month?.s ?? 0);
  const todayN = Number(day?.n ?? 0);
  const lines = [todayN ? `오늘 −${won(Number(day?.s ?? 0))} · ${todayN}건` : '오늘 기록 없음'];
  const due = dueToday.n
    ? { when: '오늘', ...dueToday }
    : dueTomorrow.n
      ? { when: '내일', ...dueTomorrow }
      : null;
  if (due) lines.push(`${due.when} 결제 ${due.n}건 · ${man1(due.sum)}만`);

  if (budget <= 0) return { headline: '예산을 정하지 않았습니다', tone: 'muted', lines };
  // 예산 상태는 한 가지 말로 쓴다(lib/money.ts의 budgetState) - 요약·기록 시트와 같은 문구다.
  // 만원 한 자리에서 0이 되는 차이는 '남음' 쪽이라 '−0만'이나 '0만 넘음'이 나오지 않는다
  const state = budgetState(left);
  return { headline: `생활비 ${state.text}`, tone: state.over ? 'neg' : 'ok', lines };
};

interface TodayEvent {
  title: string;
  starts_on: string;
  starts_at: string | null;
  ends_at: string | null;
  ends_on: string;
}

const hm = (time: string | null) => (time ? time.slice(0, 5) : null);
const label = (e: TodayEvent) => `${hm(e.starts_at) ?? '종일'} ${e.title}`;

/** '3시간 전'. 한 시간이 안 됐으면 null - 굳이 말할 만큼 오래되지 않았다 */
function agoOf(syncedAt: string, now: Date): string | null {
  const min = Math.floor(
    (now.getTime() - new Date(`${syncedAt.replace(' ', 'T')}Z`).getTime()) / 60000,
  );
  if (min < 60) return null;
  if (min < 60 * 24) return `${Math.floor(min / 60)}시간 전`;
  return `${Math.floor(min / 60 / 24)}일 전`;
}

/**
 * 일정 카드. 동기화를 돌리지 않는다 - 지금 DB에 있는 것만 읽는다.
 *   큰 줄  `오늘 일정 2건` / `오늘 일정 없음`(muted) / 연결 없음 `캘린더를 연결하세요`(muted)
 *   보조 1 오늘 남은 일정 최대 둘 `10:30 치과 · 종일 친구 결혼식`.
 *          오늘 것이 다 끝났으면 다음 일정 `다음: 12/2 19:00 저녁 약속`
 *   보조 2 가져온 지 한 시간을 넘었으면 `3시간 전 기준`
 *   경고   끊긴 소스가 있으면 `나래 연결 끊김`
 */
export const scheduleSummary: Summarizer = async (ctx = {}) => {
  const d = ctx.db ?? db;
  const now = ctx.now ?? new Date();
  const t = kst(now);

  const sources = await getSources(d);
  if (sources.length === 0) {
    return {
      headline: '캘린더를 연결하세요',
      tone: 'muted',
      lines: [],
      href: '/schedule/settings',
    };
  }

  const [todays, next] = await Promise.all([
    d.query<TodayEvent>(
      `SELECT e.title, e.starts_on, e.ends_on, e.starts_at, e.ends_at
         FROM calendar_event e
         JOIN calendar_source s ON s.id = e.source_id
        WHERE s.book_id = ? AND s.archived_at IS NULL
          AND e.starts_on <= ? AND e.ends_on >= ?
        ORDER BY e.starts_at IS NULL DESC, e.starts_at, e.id`,
      [BOOK_ID, t.ymd, t.ymd],
    ),
    d.queryOne<TodayEvent>(
      `SELECT e.title, e.starts_on, e.ends_on, e.starts_at, e.ends_at
         FROM calendar_event e
         JOIN calendar_source s ON s.id = e.source_id
        WHERE s.book_id = ? AND s.archived_at IS NULL AND e.starts_on > ?
        ORDER BY e.starts_on, e.starts_at IS NULL DESC, e.starts_at, e.id
        LIMIT 1`,
      [BOOK_ID, t.ymd],
    ),
  ]);

  // 남은 것: 종일이거나, 오늘 끝나지 않거나, 끝 시각이 아직 안 온 것
  const remaining = todays.filter(
    (e) => e.starts_at === null || e.ends_on > t.ymd || (hm(e.ends_at) ?? '24:00') > t.hm,
  );

  const lines: string[] = [];
  if (remaining.length) lines.push(remaining.slice(0, 2).map(label).join(' · '));
  else if (next) {
    const [, m, dd] = next.starts_on.split('-').map(Number);
    lines.push(`다음: ${m}/${dd} ${label(next)}`);
  }
  const synced = sources
    .filter((s) => s.status !== 'disconnected' && s.synced_at)
    .map((s) => s.synced_at as string)
    .sort()[0];
  const ago = synced ? agoOf(synced, now) : null;
  if (ago) lines.push(`${ago} 기준`);

  const cut = sources.filter((s) => s.status === 'disconnected');
  const alert = cut.length ? `${cut.map((s) => s.owner).join('·')} 연결 끊김` : undefined;

  const base = todays.length
    ? { headline: `오늘 일정 ${todays.length}건`, tone: 'ok' as const }
    : { headline: '오늘 일정 없음', tone: 'muted' as const };
  return { ...base, lines: lines.slice(0, 2), ...(alert ? { alert } : {}) };
};

/** 영역 slug → 요약. 요약을 내는 영역만 여기 있다(`Area.summary`) */
export const SUMMARIES: Record<string, Summarizer> = {
  wallet: walletSummary,
  schedule: scheduleSummary,
};

export const HUB_TIMEOUT_MS = 1500;

const FAILED: AreaSummary = { headline: '불러오지 못했습니다', tone: 'muted', lines: [] };

/**
 * 한 영역의 카드. 1.5초를 넘거나 던지면 `불러오지 못했습니다`다. 요약이 없는 영역은 null.
 * 허브는 카드마다 `<Suspense>`로 감싸 이것을 부른다 - 먼저 끝난 카드부터 보인다.
 */
export async function getHubCard(
  slug: string,
  ctx?: HubContext,
  timeoutMs = HUB_TIMEOUT_MS,
): Promise<AreaSummary | null> {
  const fn = SUMMARIES[slug];
  if (!fn) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<AreaSummary>((resolve) => {
    timer = setTimeout(() => resolve(FAILED), timeoutMs);
  });
  try {
    return await Promise.race([fn(ctx), late]);
  } catch (err) {
    console.warn(`[hub] ${slug} 요약 실패`, err);
    return FAILED;
  } finally {
    clearTimeout(timer);
  }
}
