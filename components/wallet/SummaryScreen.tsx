'use client';

import Link from 'next/link';
import { budgetState, man1 } from '@/lib/money';
import { dowOf, parseYm } from '@/lib/month';
import { useEntry, useReportBudget } from '../EntryHost';
import { HeroStat } from '../ui/HeroStat';
import { AmountText } from '../ui/AmountText';
import { Section } from '../ui/Section';
import { Card } from '../ui/Card';
import { EntryRow } from '../ui/EntryRow';
import { useFreshIds } from '../ui/useFreshIds';
import { yesterdayOf } from './dates';
import type { EntryRow as Entry } from '@/lib/types';
import type { UpcomingPayment } from '@/lib/plan';

export interface SummaryData {
  ym: string;
  todayYmd: string;
  budget: number;
  spent: number;
  /** 지난달 1일부터 같은 날짜까지 쓴 돈. 이번 달을 볼 때만, 지난달 기록이 없으면 0 */
  lastMonthSame: number;
  /** 최근 기록 다섯 줄(날짜 상관없이). 날짜 내림차순 */
  recent: Entry[];
  /** 그 줄들이 있는 날의 하루치 합계와 건수(다섯 줄에 잘린 날도 하루 전체) */
  dayTotals: Record<string, { sum: number; n: number }>;
  /** 이번 달을 볼 때만 */
  upcoming: UpcomingPayment[];
  chart: React.ReactNode;
}

/**
 * 가계부 요약. 하나의 일: 이번 달 생활비가 얼마 남았나(넘었나), 왜.
 * 결론은 **남은 생활비**다 - 쓸지 말지 판단하는 데 필요한 숫자는 남은 돈과 하루치이고,
 * 쓴 금액은 거기서 한 번 더 빼야 나온다. 넘은 뒤에는 "얼마나 빨리"와 "지난달보다"가 남는다.
 * 연결은 결론 → 근거 방향으로만: 결론 카드 → 기록, 결제 예정 줄 → 계획의 그 항목.
 */
export function SummaryScreen({
  ym,
  todayYmd,
  budget,
  spent,
  lastMonthSame,
  recent,
  dayTotals,
  upcoming,
  chart,
}: SummaryData) {
  const { openEdit } = useEntry();
  const left = budget - spent;
  useReportBudget(ym, left);

  const fresh = useFreshIds(
    recent.map((e) => ({
      id: e.id,
      sig: `${e.amount}:${e.category_id}:${e.memo}:${e.occurred_on}:${e.method_id}`,
    })),
    ym,
  );

  const rows = recent;
  const days = [...new Set(rows.map((e) => e.occurred_on))];
  const isThisMonth = ym === todayYmd.slice(0, 7);
  const showSplit = budget > 0 && ym >= todayYmd.slice(0, 7) && !budgetState(left).over;
  const hero = (
    <>
      <Hero
        ym={ym}
        todayYmd={todayYmd}
        budget={budget}
        spent={spent}
        lastMonthSame={lastMonthSame}
      />
      <div className="home-chart">{chart}</div>
      {/* 넘었거나 지난 달이면 보조 줄이 이미 예산과 쓴 돈을 말한다. 같은 숫자를 두 번 쓰지 않는다 */}
      {showSplit && (
        <div className="home-split">
          <span>
            <AmountText value={spent} unit="man" digits={1} /> 씀
          </span>
          <span>
            예산 <AmountText value={budget} unit="man" digits={1} />
          </span>
        </div>
      )}
    </>
  );

  return (
    <main className="ui-screen home">
      {budget > 0 ? (
        // 결론의 근거는 기록이다. 카드 전체가 기록으로 간다
        <Link
          href={`/wallet/log?m=${ym}`}
          className="ui-card home-hero is-link"
          aria-label="기록 보기"
        >
          <span className="home-go" aria-hidden="true">
            ›
          </span>
          {hero}
        </Link>
      ) : (
        <Card className="home-hero">{hero}</Card>
      )}

      <Section
        title="최근 기록"
        action={
          <Link className="ui-textlink" href={`/wallet/log?m=${ym}`}>
            전체 ›
          </Link>
        }
      >
        <Card flush>
          {days.length === 0 && (
            <p className="ui-empty-line">
              {isThisMonth ? '기록이 없습니다' : `${parseYm(ym).m}월 기록이 없습니다`}
            </p>
          )}
          {days.map((d) => {
            const list = rows.filter((e) => e.occurred_on === d);
            const total = dayTotals[d] ?? {
              sum: list.reduce((a, e) => a + Number(e.amount), 0),
              n: list.length,
            };
            return (
              <div key={d} className="home-day">
                <div className="home-dayhead">
                  <span>{dayLabel(d, todayYmd)}</span>
                  {/* 한 건뿐이면 그 줄이 곧 합계다. 같은 숫자를 두 번 쓰지 않는다 */}
                  {total.n > 1 && <AmountText value={total.sum} sign="minus" suffix={false} />}
                </div>
                {list.map((e) => (
                  <EntryRow
                    key={e.id}
                    entry={e}
                    flash={fresh.has(e.id)}
                    onClick={() => openEdit(e)}
                  />
                ))}
              </div>
            );
          })}
        </Card>
      </Section>

      {/* 이번 달을 볼 때만, 그리고 있을 때만. 빈 섹션을 두지 않는다 */}
      {isThisMonth && upcoming.length > 0 && (
        <Section title="결제 예정" aside="7일 안">
          <Card flush>
            {upcoming.map((u) => (
              <Link
                key={`${u.itemId}-${u.ymd}`}
                // 결제 예정의 그 항목을 계획에서 연다. 다음 달 결제면 그 달 계획으로
                href={`/wallet/plan?m=${u.ymd.slice(0, 7)}&item=${u.itemId}`}
                className="ui-row is-btn home-up"
              >
                <span className="ui-row-lead">
                  <span className="home-up-d num">{upDay(u.ymd, ym)}</span>
                </span>
                <span className="ui-row-main">
                  <span className="ui-row-title">{u.name}</span>
                  {u.method && <span className="ui-row-sub">{u.method}</span>}
                </span>
                <span className="ui-row-trail">
                  <AmountText value={u.amount} unit="man" size="body" />
                </span>
              </Link>
            ))}
          </Card>
        </Section>
      )}
    </main>
  );
}

/** `지난달 이맘때보다 12.1만 더` / `3.4만 덜`. 지난달 기록이 없으면 없다 */
function compareLine(spent: number, lastMonthSame: number) {
  if (lastMonthSame <= 0) return null;
  const diff = spent - lastMonthSame;
  if (Math.abs(diff) < 500) return '지난달 이맘때와 비슷';
  return (
    <>
      지난달 이맘때보다 <span className="num">{man1(Math.abs(diff))}</span>만{' '}
      {diff > 0 ? <b className="neg">더</b> : '덜'}
    </>
  );
}

function Hero({
  ym,
  todayYmd,
  budget,
  spent,
  lastMonthSame,
}: {
  ym: string;
  todayYmd: string;
  budget: number;
  spent: number;
  lastMonthSame: number;
}) {
  const tYm = todayYmd.slice(0, 7);
  const { m } = parseYm(ym);
  const left = budget - spent;
  const over = left < 0;
  const phase = ym === tYm ? 'now' : ym < tYm ? 'past' : 'future';

  if (budget <= 0) {
    return (
      <HeroStat
        label={phase === 'now' ? '남은 생활비' : `${m}월 생활비`}
        value={<span className="ui-hero-none">예산 없음</span>}
        sub={
          <Link className="ui-textlink" href="/wallet/plan">
            계획에서 유동 예산 정하기
          </Link>
        }
      />
    );
  }

  if (phase === 'future') {
    return (
      <HeroStat
        label={`${m}월 생활비`}
        value={<AmountText value={budget} unit="man" digits={1} size="hero" />}
        sub="아직 시작 전"
      />
    );
  }

  if (phase === 'past') {
    return (
      <HeroStat
        label={`${m}월 생활비`}
        tone={over ? 'neg' : 'ok'}
        value={<AmountText value={left} unit="man" digits={1} size="hero" />}
        sub={
          <>
            마감 · <span className="num">{man1(budget)}</span>만 중{' '}
            <span className="num">{man1(spent)}</span>만 씀
          </>
        }
      />
    );
  }

  const today = Number(todayYmd.slice(8, 10));
  const compare = compareLine(spent, lastMonthSame);

  // 넘은 것이 평소 상태다. 라벨이 방향을 말하므로 숫자에 부호를 붙이지 않는다.
  // 하루 얼마까지는 의미가 없고, 판단할 거리는 속도(하루 평균)와 지난달 대비다
  if (budgetState(left).over) {
    return (
      <HeroStat
        label={budgetState(left).label}
        tone="neg"
        value={<AmountText value={-left} unit="man" digits={1} size="hero" />}
        sub={
          <>
            예산 <span className="num">{man1(budget)}</span>만 ·{' '}
            <span className="num">{man1(spent)}</span>만 씀
          </>
        }
      >
        <div className="ui-hero-sub home-pace">
          하루 평균 <span className="num">{man1(spent / today)}</span>만
          {compare && <> · {compare}</>}
        </div>
      </HeroStat>
    );
  }

  // 오늘을 포함해 남은 날
  const dim = new Date(Number(ym.slice(0, 4)), m, 0).getDate();
  const daysLeft = dim - today + 1;
  return (
    <HeroStat
      label={budgetState(left).label}
      value={<AmountText value={left} unit="man" digits={1} size="hero" />}
      sub={
        <>
          하루 <span className="num">{man1(left / daysLeft)}</span>만 ·{' '}
          <span className="num">{daysLeft}</span>일 남음
        </>
      }
    >
      {compare && <div className="ui-hero-sub home-pace">{compare}</div>}
    </HeroStat>
  );
}

/** 결제 예정의 날짜. 보고 있는 달이면 `29일`, 다음 달이면 `12/1` */
function upDay(ymd: string, ym: string): string {
  const d = Number(ymd.slice(8, 10));
  return ymd.slice(0, 7) === ym ? `${d}일` : `${Number(ymd.slice(5, 7))}/${d}`;
}

/** `오늘 · 28일 (토)`, `어제 · 27일 (금)`, `25일 (수)` */
function dayLabel(ymd: string, todayYmd: string): string {
  const ym = ymd.slice(0, 7);
  const d = Number(ymd.slice(8, 10));
  const base = `${d}일 (${dowOf(ym, d)})`;
  if (ymd === todayYmd) return `오늘 · ${base}`;
  return ymd === yesterdayOf(todayYmd) ? `어제 · ${base}` : base;
}
