'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import { eok, man, manToWon, won } from '@/lib/money';
import { fetchLoanSchedule, saveFlatLoan } from '@/lib/actions';
import { unwrap } from '@/lib/result';
import { AmountText } from './ui/AmountText';
import { Button } from './ui/Button';
import { Card } from './ui/Card';
import { EmptyState } from './ui/EmptyState';
import { TextField } from './ui/Fields';
import { HeroStat } from './ui/HeroStat';
import { Chevron } from './ui/icons';
import { ProgressBar } from './ui/ProgressBar';
import { Sheet } from './ui/Sheet';
import { useToast, type ShowToast } from './ui/Toast';
import type { LoanView } from '@/lib/loans';
import type { ScheduleRow } from '@/lib/types';

export interface LoansData {
  ym: string;
  loans: LoanView[];
  /** 이번 달 모든 대출의 상환 합(`loansTotalOf`) */
  total: number;
  /** `?loan=ID`로 들어오면 그 대출의 회차를 펼친다 */
  focusLoanId: number | null;
}

/**
 * 대출. 이번 달 얼마 나가고, 얼마 남았나.
 *
 * 결론은 이번 달 상환 합계다. 카드마다 숫자 셋(이번 달·다음 달·남은 원금)만 두고
 * 회차 표는 확인할 때만 편다 - 펼친 채로 두면 다음 대출이 안 보인다.
 * 앱이 원리금을 계산하지 않는다. 은행이 준 표를 그대로 읽는다.
 */
export function LoansScreen({ ym, loans, total, focusLoanId }: LoansData) {
  const toast = useToast();
  const [open, setOpen] = useState<number[]>(() =>
    focusLoanId !== null && loans.some((l) => l.id === focusLoanId && !l.flat) ? [focusLoanId] : [],
  );
  const [sheet, setSheet] = useState<{ loan: LoanView; open: boolean; n: number } | null>(null);

  // 연결로 들어오면 그 대출로 내려가고 `?loan=`을 지운다 - 새로고침에 다시 펼쳐지지 않게
  useEffect(() => {
    if (focusLoanId === null) return;
    document
      .getElementById(`loan-${focusLoanId}`)
      ?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    // 주소만 고친다. 서버에 다시 물을 일이 아니다(Next가 searchParams를 맞춰 준다)
    const url = new URL(window.location.href);
    url.searchParams.delete('loan');
    window.history.replaceState(window.history.state, '', url.pathname + url.search);
  }, [focusLoanId]);

  const toggle = (id: number) =>
    setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));

  if (loans.length === 0) {
    return (
      <main className="ui-screen loans">
        <Card flush>
          <EmptyState text="대출이 없습니다" />
        </Card>
      </main>
    );
  }

  const left = loans.reduce((a, l) => a + (l.balance ?? 0), 0);

  return (
    <main className="ui-screen loans">
      <Card>
        <HeroStat
          label="이번 달 상환"
          value={<AmountText value={total} unit="man" digits={1} size="hero" />}
          sub={
            <>
              남은 원금 <span className="num">{eok(left)}</span>
            </>
          }
        />
      </Card>

      {loans.map((l) =>
        l.flat ? (
          <FlatCard
            key={l.id}
            loan={l}
            onEdit={() => setSheet((s) => ({ loan: l, open: true, n: (s?.n ?? 0) + 1 }))}
          />
        ) : (
          <ScheduledCard
            key={l.id}
            loan={l}
            ym={ym}
            open={open.includes(l.id)}
            onToggle={() => toggle(l.id)}
            toast={toast}
          />
        ),
      )}

      {sheet && (
        <FlatLoanSheet
          key={sheet.n}
          open={sheet.open}
          loan={sheet.loan}
          onClose={() => setSheet((s) => s && { ...s, open: false })}
          toast={toast}
        />
      )}
    </main>
  );
}

/** 그 달까지 낸 회차. 창 안에 그 달 이하 회차가 없으면 끝났는지(전부) 시작 전인지(0)로 본다 */
export function paidCount(l: LoanView, ym: string): number {
  let seq = 0;
  for (const r of l.rows) if (r.ym <= ym && r.seq > seq) seq = r.seq;
  if (seq) return seq;
  return l.endYm && ym > l.endYm ? l.count : 0;
}

function ScheduledCard({
  loan: l,
  ym,
  open,
  onToggle,
  toast,
}: {
  loan: LoanView;
  ym: string;
  open: boolean;
  onToggle: () => void;
  toast: ShowToast;
}) {
  const [all, setAll] = useState<ScheduleRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const original = l.originalPrincipal ?? 0;
  const paid = original > 0 && l.balance !== null ? Math.max(0, original - l.balance) : 0;
  const tableId = `loan-t-${l.id}`;
  const wrap = useRef<HTMLDivElement>(null);
  const full = all !== null;

  // 전체 표를 펴면 1회차부터 수백 줄이 펼쳐져 보던 이번 회차가 밀려난다. 이번 회차로 내려간다
  useEffect(() => {
    if (!full || !open) return;
    wrap.current
      ?.querySelector('tr.is-now')
      ?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [full, open]);

  // 긴 표 아래에서 접으면 그 카드 머리로 돌아간다. 안 그러면 다음 대출 한가운데에 떨어진다
  const collapse = () => {
    onToggle();
    document.getElementById(`loan-${l.id}`)?.scrollIntoView?.({ block: 'start' });
  };

  const loadAll = async () => {
    if (busy) return;
    setBusy(true);
    try {
      setAll(unwrap(await fetchLoanSchedule(l.id)));
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const rows = all ?? l.rows;

  return (
    <Card id={`loan-${l.id}`} className="ln-card">
      <div className="ln-head">
        <h2 className="ln-name">{l.name}</h2>
        <span className="ln-count num">
          {paidCount(l, ym)}/{l.count}회
        </span>
      </div>
      {original > 0 && (
        <div className="ln-prog">
          <ProgressBar value={paid} max={original} label={`${l.name} 상환 진행`} />
          <span className="num">{((paid / original) * 100).toFixed(1)}% 상환</span>
        </div>
      )}
      <div className="ln-boxes is-3">
        {/* 카드의 숫자는 만 단위로 맞춘다. 원 단위는 아래 상환표가 맡는다 */}
        <Box k="이번 달" v={l.thisMonth === null ? '-' : `${man(l.thisMonth)}만`} />
        <Box k="다음 달" v={l.nextMonth === null ? '-' : `${man(l.nextMonth)}만`} />
        <Box k="남은 원금" v={l.balance === null ? '-' : eok(l.balance)} />
      </div>
      <button
        type="button"
        className="ln-more"
        aria-expanded={open}
        aria-controls={tableId}
        onClick={onToggle}
      >
        {open ? '회차 접기' : '회차 보기'}
        <Chevron dir={open ? 'up' : 'down'} />
      </button>
      {/* 접혀 있으면 표가 DOM에 없다 */}
      {open && (
        <div id={tableId} ref={wrap}>
          {rows.length > 0 ? (
            <ScheduleTable rows={rows} ym={ym} />
          ) : (
            <p className="ui-empty-line">이 달 주변 회차가 없습니다</p>
          )}
          {/* 전체 표에서는 이 줄이 화면 아래에 붙어 언제든 접을 수 있다 */}
          <div className={'ln-note' + (full ? ' is-sticky' : '')}>
            {rows.some(isShifted) ? <span>* 주말이라 밀린 날</span> : <span />}
            {full ? (
              <button type="button" onClick={collapse}>
                회차 접기
              </button>
            ) : (
              l.count > l.rows.length && (
                <button type="button" onClick={loadAll} disabled={busy}>
                  {busy ? '불러오는 중' : `전체 ${l.count}회 보기`}
                </button>
              )
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

const isShifted = (r: ScheduleRow) => !!r.business_date && r.business_date !== r.due_date;

/**
 * 회차 표. 열은 다섯이다 - 원금은 원리금 − 이자라 뺐다. 360px에서 가로 스크롤 없이 들어간다.
 * 납부일은 `월-일`만 쓰고 해가 바뀌는 자리에 해를 한 줄 끼운다 - 전체 480회를 펴도 읽힌다.
 */
function ScheduleTable({ rows, ym }: { rows: ScheduleRow[]; ym: string }) {
  return (
    <table className="ln-table">
      <colgroup>
        <col className="c-seq" />
        <col className="c-date" />
        <col className="c-total" />
        <col className="c-int" />
        <col />
      </colgroup>
      <thead>
        <tr>
          <th scope="col">회차</th>
          <th scope="col">납부일</th>
          <th scope="col">원리금</th>
          <th scope="col">이자</th>
          <th scope="col">잔액</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => {
          const date = r.business_date ?? r.due_date;
          const year = r.ym.slice(0, 4);
          const newYear = i === 0 || rows[i - 1].ym.slice(0, 4) !== year;
          const shifted = isShifted(r);
          return (
            <Fragment key={r.seq}>
              {newYear && (
                <tr className="ln-year">
                  <td colSpan={5} className="num">
                    {year}
                  </td>
                </tr>
              )}
              <tr className={r.ym === ym ? 'is-now' : undefined}>
                <td className="num">{r.seq}</td>
                <td className={'num' + (shifted ? ' is-shift' : '')}>
                  {date.slice(5)}
                  {shifted ? '*' : ''}
                </td>
                <td className="num">{won(Number(r.total))}</td>
                <td className="num">{won(Number(r.interest))}</td>
                <td className="num">{won(Number(r.balance))}</td>
              </tr>
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

function Box({ k, v }: { k: string; v: string }) {
  return (
    <span className="ln-box">
      <span className="ln-box-k">{k}</span>
      <span className="ln-box-v num">{v}</span>
    </span>
  );
}

/** 만기일시상환 대출. 상환표가 없어 남은 원금과 매월 이자가 전부다. 카드 전체가 고치는 버튼이다 */
function FlatCard({ loan: l, onEdit }: { loan: LoanView; onEdit: () => void }) {
  return (
    <Card id={`loan-${l.id}`} className="ln-card is-flat" flush>
      <button type="button" className="ln-flat-btn" onClick={onEdit}>
        <span className="ln-head">
          <span className="ln-name">{l.name}</span>
          <Chevron dir="right" />
        </span>
        <span className="ln-flat-note">{l.note || '만기일시 · 매월 이자만'}</span>
        <span className="ln-boxes is-2">
          <Box k="매월 이자" v={l.thisMonth === null ? '-' : `${man(l.thisMonth)}만`} />
          <Box k="남은 원금" v={l.balance === null ? '-' : eok(l.balance)} />
        </span>
      </button>
    </Card>
  );
}

function FlatLoanSheet({
  open,
  loan,
  onClose,
  toast,
}: {
  open: boolean;
  loan: LoanView;
  onClose: () => void;
  toast: ShowToast;
}) {
  const startBalance = loan.balance === null ? '' : man(loan.balance);
  const startMonthly = loan.thisMonth === null ? '' : man(loan.thisMonth);
  const [balance, setBalance] = useState(startBalance);
  const [monthly, setMonthly] = useState(startMonthly);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * 칸 글자 → 원. 손대지 않은 칸은 원래 값을 그대로 보낸다 - 만원 칸은 100원 단위라 다시 바꾸면
   * 이자 123,456원이 123,500원이 된다. 비었거나 숫자가 아니면 0으로 저장하지 않고 묻는다
   */
  const wonOf = (text: string, start: string, original: number | null, missing: string) => {
    const t = text.trim().replace(/,/g, '');
    if (original !== null && t === start) return original;
    if (!/^\d+(\.\d*)?$/.test(t)) throw new Error(missing);
    return manToWon(t);
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const input = {
        id: loan.id,
        balance: wonOf(balance, startBalance, loan.balance, '남은 원금을 넣어주세요'),
        monthly: wonOf(monthly, startMonthly, loan.thisMonth, '매월 이자를 넣어주세요'),
      };
      unwrap(await saveFlatLoan(input));
      onClose();
      toast('저장했습니다');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={loan.name}
      footer={
        <>
          {error && (
            <p className="ln-error" role="alert">
              {error}
            </p>
          )}
          <div className="ln-sheetfoot">
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={save} busy={busy} busyLabel="저장 중">
              저장
            </Button>
          </div>
        </>
      }
    >
      <div className="ln-form">
        <TextField
          label="남은 원금 (만원)"
          inputMode="decimal"
          value={balance}
          onChange={(e) => setBalance(e.target.value)}
        />
        <TextField
          label="매월 이자 (만원)"
          inputMode="decimal"
          value={monthly}
          onChange={(e) => setMonthly(e.target.value)}
        />
      </div>
    </Sheet>
  );
}
