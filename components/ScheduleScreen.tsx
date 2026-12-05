'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import { daysInMonth, dowOf, shiftYm } from '@/lib/month';
import type { EventRow, SourceRow } from '@/lib/calendar';
import { BIRTHDAY_COOKIE, BIRTHDAY_COOKIE_SECONDS, isBirthday } from '@/lib/schedule-filter';
import { Card } from './ui/Card';
import { EmptyState } from './ui/EmptyState';
import { FilterChips } from './ui/FilterChips';
import { MonthGrid } from './ui/MonthGrid';
import { SyncStatus } from './ui/SyncStatus';
import { useToast } from './ui/Toast';
import { rememberMonth } from './shell/month';

export interface ScheduleData {
  ym: string;
  /** 오늘(YYYY-MM-DD). 서버가 KST로 만든다 */
  todayYmd: string;
  /** 아카이브하지 않은 소스 전부. 끊긴 것도 들어 있다 */
  sources: SourceRow[];
  /** 날짜 → 그날 걸치는 일정. 서버에서 흩어 놓는다(`byDayOf`) */
  byDay: Record<number, EventRow[]>;
  /** 서버가 지금 가져오는 중이다. 그동안 옛 일정을 그대로 보여준다 */
  syncing?: boolean;
  /** 서버가 읽은 생일 빼기 쿠키. 첫 화면을 이미 뺀 모양으로 그린다(깜빡이지 않게) */
  hideBirthdays?: boolean;
}

/** 생일 빼기는 쿠키가 원본이다. 바꾸면 구독자에게 알린다 */
const birthdayListeners = new Set<() => void>();
const subscribeBirthday = (fn: () => void) => {
  birthdayListeners.add(fn);
  return () => {
    birthdayListeners.delete(fn);
  };
};
const BIRTHDAY_ON = new RegExp(`(?:^|;\\s*)${BIRTHDAY_COOKIE}=1(?:;|$)`);
const readBirthdayCookie = () => BIRTHDAY_ON.test(document.cookie);
function writeBirthdayCookie(on: boolean) {
  // https에서만 secure. 로컬 dev(http://localhost)에서 붙이면 브라우저가 쿠키를 버린다
  const secure = location.protocol === 'https:' ? '; secure' : '';
  // 끌 때는 `0`을 적지 않고 지운다
  const value = on ? `1; max-age=${BIRTHDAY_COOKIE_SECONDS}` : '; max-age=0';
  document.cookie = `${BIRTHDAY_COOKIE}=${value}; path=/; samesite=lax${secure}`;
  for (const fn of birthdayListeners) fn();
}

/**
 * 동기화가 끝나면 `<Suspense>`가 화면을 갈아끼우고, 새 화면은 요청 시작 때 읽은 쿠키를 prop으로 받는다.
 * `useState(prop)`이면 그 사이에 누른 것이 되돌아간다. 처음 그릴 때(하이드레이션)만 prop을 쓰고
 * 그 뒤로는 쿠키를 읽는다
 */
const useHideBirthdays = (serverValue: boolean) =>
  useSyncExternalStore(subscribeBirthday, readBirthdayCookie, () => serverValue);

/** 09:30:00 → 09:30. 초는 화면에 필요 없다 */
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : '종일');

/** 2026-12-03 → 12/3 */
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;

/** 끊긴 사람의 색. 칩의 점은 FilterChips가 그리므로 색 자체를 흐리게 넘긴다 */
const faded = (c: string) => (/^#[0-9a-f]{6}$/i.test(c) ? `${c}73` : c);

/**
 * 일정 - 한 화면. 위는 격자(언제 뭐가 있나), 아래는 고른 날부터 그 달 끝까지(다음에 뭐가 있나).
 * 두 질문이 "고른 날부터"라는 한 목록으로 풀려서 달력과 목록을 나누지 않는다.
 *
 * **조회만 한다.** 만들기·고치기가 없고 `[+]`도 없다. 원본은 각자의 구글·네이버에 있다.
 *
 * 끊긴 소스(자격이 빠졌는데 옛 일정이 남은 것)는 사라지지 않는다. 칩·점·막대에 그대로
 * 나오되 흐리게, 그리고 동기화 줄 자리에 `다시 연결`. 격자와 목록과 칩이 같은 소스
 * 목록을 쓴다 - 한쪽은 점을 찍고 한쪽은 "없음"이라고 말하는 일이 없게.
 */
export function ScheduleScreen({
  ym,
  todayYmd,
  sources,
  byDay,
  syncing,
  hideBirthdays = false,
}: ScheduleData) {
  const router = useRouter();
  const toast = useToast();
  const agenda = useRef<HTMLDivElement>(null);
  const [fetching, setFetching] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = !!syncing || fetching || refreshing;

  const isThisMonth = ym === todayYmd.slice(0, 7);
  const todayDay = Number(todayYmd.slice(8, 10));
  const firstDay = isThisMonth ? todayDay : 1;
  const [sel, setSel] = useState(firstDay);
  // 달이 바뀌면 고른 날도 그 달의 처음(이번 달이면 오늘)으로 돌린다. 거른 사람은 그대로 둔다
  const [seenYm, setSeenYm] = useState(ym);
  if (seenYm !== ym) {
    setSeenYm(ym);
    setSel(firstDay);
  }

  /** null이면 전체. 둘을 합쳐 보는 것이 기본이다 - 같이 보려고 만든 화면이다 */
  const [only, setOnly] = useState<number | null>(null);
  const off = new Set(sources.filter((s) => s.status === 'disconnected').map((s) => s.id));
  const live = sources.filter((s) => s.status !== 'disconnected');
  const errored = sources.filter((s) => s.status === 'error' && s.sync_error);
  const cut = sources.filter((s) => s.status === 'disconnected');

  const hideBd = useHideBirthdays(hideBirthdays);
  const bdNote = useId();
  // 거르는 자리는 여기 하나다. 격자 점·칸 라벨·목록·날짜 머리가 전부 이것을 거쳐 같은 목록을 센다
  const mine = (e: EventRow) => only === null || e.source_id === only;
  const keep = (list: EventRow[] = []) =>
    list.filter((e) => mine(e) && !(hideBd && isBirthday(e.title)));
  // 칩을 그릴지는 사람과 상관없이 그 달 전체로 센다. 사람 칩을 누를 때마다 나타났다 사라지면 줄이 흔들린다
  const bdAll = Object.values(byDay).flat().filter((e) => isBirthday(e.title));
  // 뺀 건수는 보고 있는 사람 범위에서, 여러 날 일정은 한 번만
  const bdHidden = hideBd ? new Set(bdAll.filter(mine).map((e) => e.id)).size : 0;
  // 합쳐 볼 때만 이름을 붙인다. 한 사람만 보고 있으면 매 줄에 같은 이름이 반복될 뿐이다
  const showOwner = only === null && sources.length > 1;

  const refresh = async () => {
    setFetching(true);
    // 가져오기 라우트는 쿠키의 달로 해를 고른다. 보고 있는 달을 먼저 적어둔다
    rememberMonth(ym);
    try {
      const res = await fetch('/api/calendar/sync', { method: 'POST' });
      if (!res.ok) throw new Error(String(res.status));
      // 서버가 가져오고 다시 그린다. 원본이 진실이라 미리 그릴 것이 없다
      startRefresh(() => router.refresh());
    } catch {
      toast('가져오지 못했습니다');
    } finally {
      setFetching(false);
    }
  };

  const last = daysInMonth(ym);
  const ymdOf = (d: number) => `${ym}-${String(d).padStart(2, '0')}`;

  // 고른 날부터 말일까지. 격자의 점과 같은 일정을 센다 - 여러 날 일정은 걸친 날마다 나온다.
  // 시작한 날에만 쓰면 점은 셋인데 목록은 1건이 되어 어느 쪽을 믿을지 모르게 된다
  const days: { d: number; list: EventRow[] }[] = [];
  for (let d = sel; d <= last; d++) {
    const list = keep(byDay[d]);
    if (list.length > 0 || d === sel) days.push({ d, list });
  }

  const pick = (d: number) => {
    setSel(d);
    // 목록이 그 날부터 다시 시작한다. 첫 줄이 화면 밖이면 보이는 데까지만 당긴다
    requestAnimationFrame(() =>
      agenda.current?.firstElementChild?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }),
    );
  };

  // 달 넘기기는 기록을 쌓지 않는다. 쌓으면 뒤로 가기로 넘긴 달을 하나씩 되밟아야 일정을 떠난다
  const swipeTo = (delta: 1 | -1) => {
    const next = shiftYm(ym, delta);
    rememberMonth(next);
    router.replace(`/schedule?m=${next}`);
  };

  return (
    <main className="ui-screen sch">
      {/* 거른 결과를 보기 전에 고른다. 사람 칩은 둘 이상일 때만(FilterChips가 하나면 안 그린다),
          생일 칩은 그 달에 생일이 있을 때만. 둘 다 없으면 줄을 그리지 않는다 */}
      {(sources.length > 1 || bdAll.length > 0) && (
        <div className="sch-filters">
          <FilterChips
            label="사람"
            items={sources.map((s) => ({
              id: s.id,
              label: off.has(s.id) ? `${s.owner} 끊김` : s.owner,
              color: off.has(s.id) ? faded(s.color) : s.color,
            }))}
            value={only}
            onChange={setOnly}
          />
          {/* "누구 것"과 다른 종류라 사람 묶음 밖, 오른쪽 끝에 둔다. 이름은 상태 따라 바뀌지 않는다 */}
          {bdAll.length > 0 && (
            <button
              type="button"
              className="ui-chipbtn sch-bday"
              aria-pressed={hideBd}
              aria-describedby={bdHidden > 0 ? bdNote : undefined}
              onClick={() => writeBirthdayCookie(!hideBd)}
            >
              생일 빼고
              {bdHidden > 0 && (
                <span className="num" aria-hidden="true">
                  {bdHidden}
                </span>
              )}
            </button>
          )}
          {/* 버튼의 설명으로만 읽힌다. `hidden`이 없으면 버튼 다음에 따로 한 번 더 읽힌다
              (aria-describedby는 숨긴 요소의 글자도 읽는다) */}
          {bdHidden > 0 && (
            <span id={bdNote} hidden>
              {bdHidden}건 숨김
            </span>
          )}
        </div>
      )}

      <Card className="sch-cal">
        {/* 좌우로 밀면 옆 달. 화살표 버튼을 두지 않는 규칙은 그대로다 */}
        <MonthGrid
          ym={ym}
          today={todayYmd}
          selected={sel}
          onSelect={pick}
          onSwipe={swipeTo}
          cellClass={(d) => (ymdOf(d) < todayYmd ? 'is-past' : undefined)}
          cellLabel={(d, base) => {
            const n = keep(byDay[d]).length;
            return n ? `${base}, 일정 ${n}건` : base;
          }}
          renderCell={(d) => {
            const list = keep(byDay[d]);
            // 점 세 개까지만 찍는다. 그 이상은 세는 것이 아니라 '많다'는 뜻이다
            return list.length ? (
              <span className="sch-dots" aria-hidden="true">
                {list.slice(0, 3).map((e) => (
                  <i
                    key={e.id}
                    className={off.has(e.source_id) ? 'is-off' : undefined}
                    style={{ background: e.color }}
                  />
                ))}
              </span>
            ) : null;
          }}
        />
      </Card>

      {sources.length === 0 ? (
        <Card>
          <EmptyState
            text="연결한 캘린더가 없습니다"
            action={{ label: '캘린더 연결', href: '/schedule/settings' }}
          />
        </Card>
      ) : (
        <>
          {/* 격자 바로 아래. 언제 기준의 화면인지가 곧 마지막으로 가져온 때다 */}
          {live.length > 0 && <SyncStatus sources={live} busy={busy} onRefresh={refresh} />}

          {(cut.length > 0 || errored.length > 0) && (
            <div className="sch-warns">
              {/* 끊긴 사람은 한 줄로 모은다. 가는 곳(설정)이 같아 링크를 여러 번 두지 않는다 */}
              {cut.length > 0 && (
                <div className="sch-warn" role="alert">
                  <span>{cut.map((s) => s.owner).join(' · ')} 연결이 끊겼습니다</span>
                  <Link href="/schedule/settings" className="sch-warn-link">
                    다시 연결
                  </Link>
                </div>
              )}
              {/* 실패를 조용히 넘기지 않는다. 옛 일정을 보여주면서 아무 말도 안 하는 것이 최악이다 */}
              {errored.map((s) => (
                <div key={s.id} className="sch-warn" role="alert">
                  <span>
                    {s.owner} · {s.sync_error}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="sch-agenda" ref={agenda}>
            {days.map(({ d, list }) => {
              const ymd = ymdOf(d);
              const isToday = isThisMonth && d === todayDay;
              const past = ymd < todayYmd;
              return (
                <section key={d} className={'sch-day' + (past ? ' is-past' : '')}>
                  <h2 className="sch-day-head">
                    <span>
                      <span className="num">{d}</span>일 ({dowOf(ym, d)}){isToday && ' · 오늘'}
                    </span>
                    {list.length > 0 && <span className="num">{list.length}건</span>}
                  </h2>
                  <Card flush>
                    {list.length === 0 ? (
                      <p className="ui-empty-line">일정 없음</p>
                    ) : (
                      list.map((e) => {
                        const sub = [
                          showOwner ? e.owner : null,
                          e.location,
                          e.ends_on !== e.starts_on ? `~ ${md(e.ends_on)}` : null,
                        ].filter(Boolean);
                        return (
                          <div
                            key={e.id}
                            className={'sch-ev' + (off.has(e.source_id) ? ' is-off' : '')}
                          >
                            <i className="sch-ev-bar" style={{ background: e.color }} />
                            <span className="sch-ev-tm num">
                              {/* 종일 일정은 이어지는 날에도 종일이다(허브와 같은 말). 시각이 있는
                                  일정만 그 날 시작 시각이 없으니 계속이다 */}
                              {e.starts_on < ymd && e.starts_at ? '계속' : hhmm(e.starts_at)}
                            </span>
                            <span className="sch-ev-main">
                              <b>{e.title}</b>
                              {sub.length > 0 && <em>{sub.join(' · ')}</em>}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </Card>
                </section>
              );
            })}
          </div>
        </>
      )}
    </main>
  );
}
