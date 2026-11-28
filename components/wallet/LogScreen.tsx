'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { budgetState, man1, won } from '@/lib/money';
import { dowOf, parseYm, shiftYm } from '@/lib/month';
import { useEntry, useReportBudget, useReportDate } from '../EntryHost';
import { useGoMonth } from '../shell/month';
import { AmountText } from '../ui/AmountText';
import { Card } from '../ui/Card';
import { CategoryBadge } from '../ui/CategoryBadge';
import { Chip } from '../ui/Chip';
import { EntryRow } from '../ui/EntryRow';
import { ListRow } from '../ui/ListRow';
import { MonthGrid } from '../ui/MonthGrid';
import { useFreshIds } from '../ui/useFreshIds';
import type { EntryRow as Entry } from '@/lib/types';
import type { DayPlan } from '@/lib/plan';

/** 카테고리 칩 하나. 그 달 합계 겸 필터 */
export interface CategoryChip {
  id: number;
  name: string;
  hue: number | null | undefined;
  total: number;
  count: number;
}

export interface LogData {
  ym: string;
  todayYmd: string;
  budget: number;
  spent: number;
  /** 그 달 기록. 날짜 내림차순 */
  entries: Entry[];
  /** 그 달 카테고리별 합계. 큰 순 */
  chips: CategoryChip[];
  plansByDay: Record<number, DayPlan[]>;
  /** 검색어. 비면 검색 중이 아니다 */
  q: string;
  /** 검색 결과(모든 달). 검색어가 없으면 null */
  results: Entry[] | null;
}

/** 검색칸이 멈춘 뒤 이만큼 기다렸다가 서버에 묻는다 */
export const SEARCH_DEBOUNCE_MS = 300;

/** `카페·간식` → `카페`. 칩 한 줄에 다섯 글자 이름이 넘친다 */
const shortName = (name: string) => name.split('·')[0];

/**
 * 기록. 이번 달 생활비 기록을 훑고, 찾고, 고친다.
 *
 * 위에서부터 검색칸 → 한 줄 요약 → 카테고리 칩(합계 겸 필터) → 월 격자(색인) → 그 달 기록 전부.
 * 결론 숫자를 크게 두지 않는다 - 결론은 요약 화면의 몫이다.
 * 격자는 색인이다. 날짜를 누르면 그 날 머리로 내려가고, 거기서 그 날짜로 기록을 연다.
 */
export function LogScreen(props: LogData) {
  const { ym, budget, spent, q, results } = props;
  useReportBudget(ym, budget - spent);

  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [text, setText] = useState(q);
  const [focused, setFocused] = useState(false);
  // 마지막으로 서버에 보낸 검색어. 그것과 다른 `q`가 들어오면 뒤로 가기다
  const [sent, setSent] = useState(q);
  // 검색에 들어갈 때 기록을 하나 쌓았나. 쌓았으면 뒤로 가기 = 검색 닫기다
  const [pushed, setPushed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const searching = focused || text !== '' || q !== '';

  // 뒤로 가기로 검색어가 바뀌어 들어오면 칸도 따라간다. 내가 보낸 것이 돌아온 것이면 그대로 둔다 -
  // 그사이 더 친 글자를 지우면 안 된다
  const [seenQ, setSeenQ] = useState(q);
  if (seenQ !== q) {
    setSeenQ(q);
    if (q !== sent) {
      setSent(q);
      setText(q);
      // 뒤로 가기로 검색어가 비면 검색을 닫는다
      if (q === '') {
        setFocused(false);
        setPushed(false);
      }
    }
  }

  /**
   * 검색에 들어갈 때 기록을 하나 쌓고, 그 뒤 치는 글자는 그 자리를 바꿔치기한다.
   * 그래서 뒤로 가기는 화면을 떠나지 않고 검색을 닫는다. 칸을 비우면 쌓은 것을 걷는다
   */
  const go = (term: string) => {
    setSent(term);
    if (!term && pushed) {
      setPushed(false);
      router.back();
      return;
    }
    const url = term ? `/wallet/log?q=${encodeURIComponent(term)}` : '/wallet/log';
    const enter = term !== '' && sent === '' && !pushed;
    if (enter) setPushed(true);
    startTransition(() => {
      if (enter) router.push(url, { scroll: false });
      else router.replace(url, { scroll: false });
    });
  };

  // 멈춘 뒤 300ms에 서버에 묻는다. API 라우트 없이 `?q=`로 서버 렌더한다
  const term = text.trim();
  const goRef = useRef(go);
  useEffect(() => {
    goRef.current = go;
  });
  useEffect(() => {
    if (term === sent) return;
    const t = window.setTimeout(() => goRef.current(term), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [term, sent]);

  const cancel = () => {
    setText('');
    setFocused(false);
    input.current?.blur();
    if (sent !== '') go('');
  };

  return (
    <main className={'ui-screen log' + (searching ? ' is-searching' : '')}>
      <div className="log-search" role="search">
        <label className="log-search-box">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" />
            <path d="M16 16l4 4" />
          </svg>
          <input
            ref={input}
            type="search"
            enterKeyHint="search"
            aria-label="기록 검색"
            placeholder="기록 검색"
            value={text}
            maxLength={40}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        {searching && (
          // 포커스를 잃기 전에 누른 것으로 친다. 안 그러면 blur로 버튼이 먼저 사라진다
          <button
            type="button"
            className="log-search-cancel"
            onMouseDown={(e) => e.preventDefault()}
            onClick={cancel}
          >
            취소
          </button>
        )}
      </div>

      {searching ? (
        <SearchResults q={q} results={results} stale={pending || term !== q} />
      ) : (
        // 달이 바뀌면 처음부터 다시 그린다 - 고른 날·필터가 처음으로 돌아가고, 새 달의 줄이
        // 전부 '방금 저장한 줄'로 반짝이지 않는다
        <MonthLog key={ym} {...props} />
      )}
    </main>
  );
}

/* ── 검색 결과 ─────────────────────────────────────────── */

function SearchResults({
  q,
  results,
  stale,
}: {
  q: string;
  results: Entry[] | null;
  stale: boolean;
}) {
  const { openEdit } = useEntry();
  if (!q || results === null) return null;
  if (results.length === 0) {
    return (
      <Card flush aria-busy={stale || undefined}>
        <p className="ui-empty-line">&apos;{q}&apos; 기록이 없습니다</p>
      </Card>
    );
  }

  // 달별로 묶는다. 결과가 이미 최신순이라 처음 나온 순서가 곧 달의 순서다
  const months: { ym: string; list: Entry[] }[] = [];
  for (const e of results) {
    const key = e.occurred_on.slice(0, 7);
    const last = months[months.length - 1];
    if (last?.ym === key) last.list.push(e);
    else months.push({ ym: key, list: [e] });
  }

  return (
    <div className={'log-results' + (stale ? ' is-stale' : '')} aria-busy={stale || undefined}>
      {months.map(({ ym, list }) => {
        const { y, m } = parseYm(ym);
        const sum = list.reduce((a, e) => a + Number(e.amount), 0);
        return (
          <section key={ym} className="log-day">
            <h2 className="log-dayhead">
              <span>
                {y}년 {m}월 · {list.length}건 · <span className="num">{man1(sum)}</span>만
              </span>
            </h2>
            <Card flush>
              {list.map((e) => (
                <ListRow
                  key={e.id}
                  className="log-sr"
                  leading={
                    <>
                      <span className="log-sr-d num">
                        {Number(e.occurred_on.slice(5, 7))}/{Number(e.occurred_on.slice(8, 10))}
                      </span>
                      <CategoryBadge hue={e.category_hue} name={e.category_name} />
                    </>
                  }
                  title={e.memo || e.category_name}
                  sub={e.method_name ? `${e.category_name} · ${e.method_name}` : e.category_name}
                  trailing={
                    <AmountText value={Number(e.amount)} sign="minus" suffix={false} size="body" />
                  }
                  onClick={() => openEdit(e)}
                />
              ))}
            </Card>
          </section>
        );
      })}
    </div>
  );
}

/* ── 한 달 ─────────────────────────────────────────────── */

function MonthLog({ ym, todayYmd, budget, spent, entries, chips, plansByDay }: LogData) {
  const { openNew, openEdit } = useEntry();
  const goMonth = useGoMonth();
  const tYm = todayYmd.slice(0, 7);
  const initialSel = ym === tYm ? Number(todayYmd.slice(8, 10)) : null;

  const [cat, setCat] = useState<number | null>(null);
  const [sel, setSel] = useState<number | null>(initialSel);
  // 계획 결제가 여럿인 날은 한 줄로 접어 둔다. 생활비 기록을 훑는 화면이다
  const [openPlans, setOpenPlans] = useState<number[]>([]);
  // 네비의 [+]도 고른 날로 연다
  useReportDate(sel === null ? null : `${ym}-${String(sel).padStart(2, '0')}`);
  // 고른 카테고리가 이 달에 없으면(마지막 기록을 지웠다) 필터를 푼다
  const activeCat = cat !== null && chips.some((c) => c.id === cat) ? cat : null;

  // 날짜를 누르면 그 날 머리로 내려간다. 머리가 새로 생기는 날도 있어 그린 뒤에 내려간다
  // 같은 날을 다시 눌러도 내려가도록 누를 때마다 새 객체다
  const [scrollTo, setScrollTo] = useState<{ day: number } | null>(null);
  useEffect(() => {
    if (scrollTo === null) return;
    const el = document.getElementById(`log-d-${scrollTo.day}`);
    el?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [scrollTo]);

  const fresh = useFreshIds(
    entries.map((e) => ({
      id: e.id,
      sig: `${e.amount}:${e.category_id}:${e.memo}:${e.occurred_on}:${e.method_id}`,
    })),
    ym,
  );

  const shown = useMemo(
    () => (activeCat === null ? entries : entries.filter((e) => e.category_id === activeCat)),
    [entries, activeCat],
  );

  const byDay = useMemo(() => {
    const m = new Map<number, Entry[]>();
    for (const e of shown) {
      const d = Number(e.occurred_on.slice(8, 10));
      const list = m.get(d);
      if (list) list.push(e);
      else m.set(d, [e]);
    }
    return m;
  }, [shown]);

  const sums = useMemo(() => {
    const m = new Map<number, number>();
    for (const [d, list] of byDay)
      m.set(
        d,
        list.reduce((a, e) => a + Number(e.amount), 0),
      );
    return m;
  }, [byDay]);
  const max = Math.max(0, ...sums.values());

  // 기록 없는 날은 머리를 그리지 않는다 - 고른 날만 예외다
  const days = [...byDay.keys()];
  if (sel !== null && !byDay.has(sel)) days.push(sel);
  days.sort((a, b) => b - a);

  const { m } = parseYm(ym);
  const chip = activeCat === null ? null : chips.find((c) => c.id === activeCat)!;
  const total = chips.reduce((a, c) => a + c.total, 0);

  return (
    <>
      <p className="log-strip">
        {chip ? (
          <>
            {shortName(chip.name)} <b className="num">{man1(chip.total)}</b>만 ·{' '}
            <span className="num">{chip.count}</span>건
          </>
        ) : (
          <SpentLine budget={budget} spent={spent} />
        )}
      </p>

      {chips.length > 1 && (
        <div className="log-chips" role="group" aria-label="카테고리">
          <button
            type="button"
            className="ui-chipbtn"
            aria-pressed={activeCat === null}
            onClick={() => setCat(null)}
          >
            전체 <b className="num">{man1(total)}</b>
          </button>
          {chips.map((c) => (
            <button
              key={c.id}
              type="button"
              className="ui-chipbtn"
              aria-pressed={activeCat === c.id}
              onClick={() => setCat(activeCat === c.id ? null : c.id)}
            >
              {shortName(c.name)} <b className="num">{man1(c.total)}</b>
            </button>
          ))}
        </div>
      )}

      <Card className="log-grid">
        <MonthGrid
          ym={ym}
          today={todayYmd}
          selected={sel}
          onSelect={(d) => {
            setSel(d);
            setScrollTo({ day: d });
          }}
          onSwipe={(delta) => goMonth(shiftYm(ym, delta))}
          cellClass={(d) => {
            const s = sums.get(d) ?? 0;
            if (s <= 0 || max <= 0) return undefined;
            const r = s / max;
            return r <= 1 / 3 ? 'is-l1' : r <= 2 / 3 ? 'is-l2' : 'is-l3';
          }}
          cellLabel={(d, base) => {
            const s = sums.get(d) ?? 0;
            const bits = [base];
            if (s > 0) bits.push(`${won(s)}원 지출`);
            if (activeCat === null && plansByDay[d]) bits.push('결제 예정 있음');
            return bits.join(', ');
          }}
          renderCell={(d) => {
            const s = sums.get(d) ?? 0;
            return (
              <>
                {s > 0 && <span className="log-cell-a num">{man1(s)}</span>}
                {activeCat === null && plansByDay[d] && (
                  <i className="log-cell-plan" aria-hidden="true" />
                )}
              </>
            );
          }}
          footer={
            <div className="log-legend" aria-hidden="true">
              <span>
                <b className="log-legend-cell num">4.2</b>지출(만원)
              </span>
              <span>
                <i className="log-legend-dot" />
                결제 예정
              </span>
            </div>
          }
        />
      </Card>

      {days.length === 0 ? (
        <Card flush>
          <p className="ui-empty-line">{m}월 기록이 없습니다</p>
        </Card>
      ) : (
        <div className="log-days">
          {days.map((d) => {
            const list = byDay.get(d) ?? [];
            const plans = activeCat === null ? (plansByDay[d] ?? []) : [];
            const isSel = d === sel;
            return (
              <section key={d} id={`log-d-${d}`} className="log-day">
                <div className="log-dayhead">
                  <h2>
                    {d}일 ({dowOf(ym, d)})
                    {/* 한 건뿐이면 합계가 줄 금액과 같은 숫자라 쓰지 않는다 */}
                    {list.length > 0 && <> · {list.length}건</>}
                    {list.length > 1 && (
                      <>
                        {' '}
                        · <span className="num">{won(sums.get(d) ?? 0)}</span>
                      </>
                    )}
                  </h2>
                  {isSel && (
                    <button
                      type="button"
                      className="log-add"
                      onClick={() => openNew(`${ym}-${String(d).padStart(2, '0')}`)}
                    >
                      + 기록
                    </button>
                  )}
                </div>
                <Card flush>
                  {plans.length > 1 && !openPlans.includes(d) ? (
                    <ListRow
                      dim
                      className="log-plan"
                      leading={<Chip>계획</Chip>}
                      title={`${plans.length}건`}
                      sub={plans.map((p) => p.name).join(', ')}
                      trailing={
                        <AmountText
                          value={plans.reduce((a, p) => a + p.amount, 0)}
                          unit="man"
                          size="sub"
                        />
                      }
                      label={`계획 ${plans.length}건 펼치기`}
                      onClick={() => setOpenPlans((o) => [...o, d])}
                    />
                  ) : (
                    plans.map((p, i) => (
                      <ListRow
                        key={`p${i}`}
                        dim
                        className="log-plan"
                        leading={<Chip>계획</Chip>}
                        title={p.name}
                        sub={p.method ?? undefined}
                        trailing={<AmountText value={p.amount} unit="man" size="sub" />}
                      />
                    ))
                  )}
                  {list.map((e) => (
                    <EntryRow
                      key={e.id}
                      entry={e}
                      flash={fresh.has(e.id)}
                      onClick={() => openEdit(e)}
                    />
                  ))}
                  {list.length === 0 && plans.length === 0 && (
                    <p className="ui-empty-line">기록이 없습니다</p>
                  )}
                </Card>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

/** `41.6만 씀 · 18.4만 남음`, 넘었으면 `3.2만 넘음`만 빨강. 문구는 `budgetState` 한 곳에서 만든다 */
function SpentLine({ budget, spent }: { budget: number; spent: number }) {
  const state = budgetState(budget - spent);
  return (
    <>
      <b className="num">{man1(spent)}</b>만 씀
      {budget > 0 && (
        <>
          {' '}
          · <b className={'num' + (state.over ? ' neg' : '')}>{state.text}</b>
        </>
      )}
    </>
  );
}
