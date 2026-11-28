'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { budgetState, won } from '@/lib/money';
import { daysInMonth, dowOf } from '@/lib/month';
import { addEntry, deleteEntry, restoreEntry, updateEntry } from '@/lib/actions';
import { unwrap } from '@/lib/result';
import { Sheet } from './ui/Sheet';
import { useToast } from './ui/Toast';
import { Keypad, type KeypadKey } from './ui/Keypad';
import { CategoryBadge } from './ui/CategoryBadge';
import { Chevron, CHECK, NEXT, PREV } from './ui/icons';
import type { CategoryRow } from '@/lib/types';

export interface EntryDraft {
  id: number | null;
  amount: string;
  categoryId: number;
  /** 어느 카드·계좌에서 나갔나. 계획의 유동 예산 수단이 기본값이다 */
  methodId: number | null;
  occurredOn: string;
  memo: string;
  /** 수정일 때 그 기록의 원래 금액(원). 예산 잔여를 다시 계산할 때 쓴다 */
  origAmount?: number;
}

/** 금액은 여덟 자리까지(99,999,999원) - 서버 검증(ENTRY_MAX)과 같다 */
const MAX_DIGITS = 8;
/** "이어서 기록" 영수증 줄이 떠 있는 시간. 그동안 되돌릴 수 있다 */
export const RECEIPT_MS = 5000;

/**
 * 카테고리 칸 아래 이름. `카페·간식`처럼 긴 이름은 `·` 앞 토막만, 그래도 네 글자를 넘으면
 * 말줄임 - 47px 칸에 12px로 들어가야 한다. 버튼의 이름(aria-label)은 전체 이름이다
 */
export function shortName(name: string): string {
  const head = name.split('·')[0];
  const chars = [...head];
  return chars.length > 4 ? chars.slice(0, 3).join('') + '…' : head;
}

/** 메모 추천 칩 수. 한 줄 가로 스크롤 */
const MEMO_CHIPS = 8;

type Receipt = { text: string; id: number | null } | null;

/**
 * 생활비 기록 시트 - 가장 잦은 작업이다. `[+] → 금액 → 저장` 세 동작.
 *
 * 스크롤 없이 저장까지 보인다(390 x 664 기준). 그보다 작으면 본문이 스크롤되고
 * 버튼 줄은 시트 바닥에 붙어 언제나 보인다.
 *
 * 카테고리 자리는 설정의 순서 그대로다. 기본 선택만 최근 것이다 - 자리가 바뀌면
 * 근육 기억이 매번 깨진다. 수단은 새 시트를 겹치지 않고 키패드 자리를 갈아끼운다.
 */
export function EntrySheet({
  draft,
  setDraft,
  onDismiss,
  categories,
  methods,
  budgetLeft,
  memos,
}: {
  draft: EntryDraft | null;
  setDraft: (d: EntryDraft | null) => void;
  /** 저장하지 않고 닫을 때(스크림·끌어내리기·Esc). 없으면 setDraft(null) */
  onDismiss?: () => void;
  categories: CategoryRow[];
  methods: { id: number; name: string }[];
  /** 그 달 유동 예산 잔여(원). 모르면 null - 힌트 줄을 비운다 */
  budgetLeft?: number | null;
  /** 카테고리별 자주 쓴 메모(최대 8). 메모칸에 포커스가 가면 키패드 자리에 칩으로 뜬다 */
  memos?: Record<number, string[]>;
}) {
  const toast = useToast();
  const dateId = useId();
  const [busy, setBusy] = useState(false);
  // busy는 다음 렌더에야 보인다. 한 프레임에 저장을 두 번 누르면(두 번 탭, Enter와 탭) 둘 다 false를
  // 읽고 두 건이 들어간다
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'keys' | 'methods' | 'memo'>('keys');
  const [receipt, setReceipt] = useState<Receipt>(null);
  const receiptTimer = useRef<number | undefined>(undefined);
  // 고칠 때 금액은 "골라진" 채로 연다. 첫 숫자 키가 그 값을 갈아끼운다 - 덧붙이면 6,500에
  // 7을 눌러 65,007이 된다. 고칠 때는 거의 언제나 금액을 처음부터 다시 넣는다
  const [selected, setSelected] = useState(!!draft?.id);
  const replaceNext = useRef(false);
  useEffect(() => {
    replaceNext.current = selected;
  }, [selected]);

  // 새로 열릴 때마다 시트 안의 상태를 비운다
  const [wasOpen, setWasOpen] = useState(!!draft);
  if (!!draft !== wasOpen) {
    setWasOpen(!!draft);
    if (draft) {
      setSelected(draft.id !== null);
      setMode('keys');
      setError(null);
      setReceipt(null);
      setBusy(false);
    }
  }

  useEffect(() => () => window.clearTimeout(receiptTimer.current), []);
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  }, [draft]);

  const dismiss = onDismiss ?? (() => setDraft(null));
  // 바로 앞에 고친 값 위에 고친다. 렌더 사이에 탭이 여럿 들어와도 하나도 잃지 않는다 -
  // 화면이 그린 draft(prop)는 다음 렌더까지 옛 값이다
  const patch = (p: Partial<EntryDraft> | ((d: EntryDraft) => Partial<EntryDraft>)) => {
    const d = latest.current;
    if (!d) return;
    const next = { ...d, ...(typeof p === 'function' ? p(d) : p) };
    latest.current = next;
    setDraft(next);
  };

  if (!draft) return <Sheet open={false} onClose={dismiss} tall />;

  const amount = Number(draft.amount || 0);
  const ok = amount > 0;
  const cat = categories.find((c) => c.id === draft.categoryId);
  const method = methods.find((m) => m.id === draft.methodId);
  const editing = draft.id !== null;
  // 고른 카테고리의 자주 쓴 메모. 친 글자가 있으면 그 글자로 시작하는 것만, 똑같은 것은 뺀다
  const typed = draft.memo.trim();
  const suggestions = (memos?.[draft.categoryId] ?? [])
    .filter((m) => m !== typed && (!typed || m.startsWith(typed)))
    .slice(0, MEMO_CHIPS);

  // 수정일 때는 그 기록의 원래 금액이 이미 소진액에 들어 있다. 빼고 다시 더한다
  const orig = editing ? (draft.origAmount ?? 0) : 0;
  const after = budgetLeft == null ? null : budgetLeft + orig - amount;

  const ym = draft.occurredOn.slice(0, 7);
  const day = Number(draft.occurredOn.slice(8, 10));
  const month = Number(draft.occurredOn.slice(5, 7));
  const last = daysInMonth(ym);

  const key = (k: KeypadKey) => {
    setError(null);
    if (replaceNext.current) {
      replaceNext.current = false;
      setSelected(false);
      if (k !== 'del' && k !== 'clear') return patch({ amount: k.replace(/^0+/, '') });
    }
    if (k === 'clear') return patch({ amount: '' });
    if (k === 'del') return patch((d) => ({ amount: d.amount.slice(0, -1) }));
    patch((d) => {
      const next = (d.amount + k).replace(/^0+/, '');
      return next.length > MAX_DIGITS ? {} : { amount: next };
    });
  };

  // 며칠치를 몰아서 넣을 때 시트를 닫았다 다시 열지 않아도 되게 한다.
  // 그 달 안에서만 움직인다 - 보고 있는 달을 벗어나면 저장한 기록이 목록에 나타나지 않아서
  // 안 들어간 것처럼 보인다. 달을 넘기려면 위의 월을 바꾼다
  const shiftDay = (delta: number) => {
    const d = day + delta;
    if (d < 1 || d > last) return;
    patch({ occurredOn: `${ym}-${String(d).padStart(2, '0')}` });
  };

  const payload = () => ({
    amount,
    categoryId: draft.categoryId,
    methodId: draft.methodId,
    occurredOn: draft.occurredOn,
    memo: draft.memo,
  });

  const save = async (stay: boolean) => {
    if (!ok || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    let newId: number | null = null;
    try {
      if (editing) {
        unwrap(await updateEntry({ id: draft.id as number, ...payload() }));
      } else {
        const res: unknown = unwrap(await addEntry(payload()));
        newId =
          res && typeof res === 'object' && 'id' in res && typeof res.id === 'number'
            ? res.id
            : null;
        if (stay) {
          // 토스트 대신 시트 안 영수증 한 줄. 토스트는 시트 위쪽에 떠서 날짜 줄을 가린다
          const id = newId;
          window.clearTimeout(receiptTimer.current);
          setReceipt({ text: `✓ ${cat?.name ?? ''} ${won(amount)}원`, id });
          receiptTimer.current = window.setTimeout(() => setReceipt(null), RECEIPT_MS);
          // 날짜·카테고리·수단은 그대로 둔다. 같은 날 여러 건을 넣는 흐름이다
          patch({ amount: '', memo: '' });
          return;
        }
      }
      const savedId = editing ? (draft.id as number) : (newId as number | null);
      const saved = { ...draft, amount: String(amount) };
      setDraft(null);
      // 무엇이 저장됐는지 말하고, 방금 것을 바로 고칠 수 있게 한다
      toast(
        `${cat?.name ?? ''} ${won(amount)}원 저장했습니다`,
        savedId ? () => setDraft({ ...saved, id: savedId, origAmount: amount }) : undefined,
        '고치기',
      );
    } catch (e) {
      setError((e as Error).message || '저장하지 못했습니다');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const undoReceipt = async () => {
    const id = receipt?.id;
    window.clearTimeout(receiptTimer.current);
    setReceipt(null);
    if (!id) return;
    try {
      unwrap(await deleteEntry(id));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async () => {
    if (!editing || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const id = draft.id as number;
    const label = `${cat?.name ?? ''} ${won(amount)}원`;
    try {
      unwrap(await deleteEntry(id));
      setDraft(null);
      toast(`${label}을 지웠습니다`, async () => {
        // 되돌리기도 실패할 수 있다. 조용히 넘기면 지운 줄이 돌아온 줄 안다
        try {
          unwrap(await restoreEntry(id));
        } catch (e) {
          toast((e as Error).message || '되돌리지 못했습니다');
        }
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  // 예산 상태는 어디서나 같은 말이다(`budgetState`): `18.4만 남음 → 17.6만 남음`, `49.2만 넘음 → 49.9만 넘음`
  const hint = () => {
    if (after === null || budgetLeft == null) return null;
    const now = budgetState(budgetLeft);
    const nowEl = <b className={'num' + (now.over ? ' neg' : '')}>{now.text}</b>;
    if (!ok || amount === orig) return <>생활비 {nowEl}</>;
    const next = budgetState(after);
    return (
      <>
        생활비 {nowEl} → <b className={'num' + (next.over ? ' neg' : '')}>{next.text}</b>
      </>
    );
  };

  const footer = (
    <>
      {error && (
        <p className="entry-error" role="alert">
          {error}
        </p>
      )}
      <div className="entry-foot">
        {editing ? (
          <button
            type="button"
            className="ui-btn is-secondary is-danger-text entry-side"
            onClick={remove}
            disabled={busy}
          >
            삭제
          </button>
        ) : (
          <button
            type="button"
            className="ui-btn is-secondary entry-side"
            onClick={() => save(true)}
            disabled={!ok || busy}
          >
            이어서 기록
          </button>
        )}
        <button
          type="button"
          className="ui-btn is-primary"
          onClick={() => save(false)}
          disabled={!ok || busy}
        >
          {busy ? '저장 중' : '저장'}
        </button>
      </div>
    </>
  );

  return (
    <Sheet open onClose={dismiss} tall labelledBy={dateId} footer={footer} className="entry-sheet">
      <div className="entry-head" data-sheet-drag>
        <button
          type="button"
          className="entry-step"
          onClick={() => shiftDay(-1)}
          disabled={day <= 1}
          aria-label="이전 날"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {PREV}
          </svg>
        </button>
        <b id={dateId} className="entry-date">
          <span className="num">{month}</span>월 <span className="num">{day}</span>일 (
          {dowOf(ym, day)})
        </b>
        <button
          type="button"
          className="entry-step"
          onClick={() => shiftDay(1)}
          disabled={day >= last}
          aria-label="다음 날"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {NEXT}
          </svg>
        </button>
      </div>

      {receipt && (
        <div className="entry-receipt" role="status">
          <span>{receipt.text}</span>
          {receipt.id !== null && (
            <button type="button" onClick={undoReceipt}>
              되돌리기
            </button>
          )}
        </div>
      )}

      <div
        className="entry-amount"
        tabIndex={-1}
        data-autofocus
        aria-label={`금액 ${won(amount)}원`}
      >
        {editing && <div className="entry-tag">기록 수정</div>}
        <div
          className={
            'entry-amount-v num' + (ok ? '' : ' is-zero') + (selected ? ' is-selected' : '')
          }
          aria-hidden="true"
        >
          {won(amount)}
          <span className="u">원</span>
        </div>
        <div className="entry-hint">{hint()}</div>
      </div>

      <div className="entry-cats" role="radiogroup" aria-label="카테고리">
        {categories.map((c) => {
          const on = c.id === draft.categoryId;
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={c.name}
              className={'entry-cat' + (on ? ' is-on' : '')}
              onClick={() => patch({ categoryId: c.id })}
            >
              <CategoryBadge hue={c.hue} name={c.name} size={40} selected={on} />
              <span>{shortName(c.name)}</span>
            </button>
          );
        })}
      </div>

      <div className="entry-mrow">
        <input
          className="entry-memo"
          value={draft.memo}
          maxLength={40}
          placeholder="메모"
          aria-label="메모"
          enterKeyHint="done"
          onFocus={() => setMode('memo')}
          onBlur={() => setMode('keys')}
          onChange={(e) => patch({ memo: e.target.value })}
        />
        {/* 계획의 유동 예산이 나가는 수단이 기본값이다. 다른 카드로 쓴 날만 바꾼다 */}
        <button
          type="button"
          className={'entry-method' + (mode === 'methods' ? ' is-open' : '')}
          aria-expanded={mode === 'methods'}
          aria-label={`지급 수단 ${method?.name ?? '없음'}`}
          onClick={() => setMode(mode === 'methods' ? 'keys' : 'methods')}
        >
          <span>{method?.name ?? '수단'}</span>
          <Chevron dir={mode === 'methods' ? 'up' : 'down'} />
        </button>
      </div>

      {mode === 'keys' && <Keypad onKey={key} />}
      {mode === 'memo' && suggestions.length > 0 && (
        // 한글 자판 입력을 칩 한 번으로. 누르는 동안 메모칸의 포커스를 뺏지 않는다 -
        // 키보드가 내려갔다 올라오면 시트가 흔들린다
        <div className="entry-memos" role="group" aria-label="자주 쓴 메모">
          {suggestions.map((m) => (
            <button
              key={m}
              type="button"
              className="ui-chipbtn"
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => patch({ memo: m })}
            >
              {m}
            </button>
          ))}
        </div>
      )}
      {mode === 'methods' && (
        <div className="entry-methods" role="radiogroup" aria-label="지급 수단">
          {methods.map((m) => {
            const on = m.id === draft.methodId;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={on}
                className={'entry-mopt' + (on ? ' is-on' : '')}
                onClick={() => {
                  patch({ methodId: m.id });
                  setMode('keys');
                }}
              >
                <span>{m.name}</span>
                {on && (
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    {CHECK}
                  </svg>
                )}
              </button>
            );
          })}
        </div>
      )}
    </Sheet>
  );
}
