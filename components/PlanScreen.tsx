'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { budgetState, man, man1, manToWon, won } from '@/lib/money';
import { parseYm } from '@/lib/month';
import {
  archiveGroup,
  archiveItem,
  clearOverride,
  restoreGroup,
  restoreItem,
  saveGroup,
  saveItem,
  setItemAmount,
  skipItemThisMonth,
} from '@/lib/actions';
import { unwrap, type ActionResult } from '@/lib/result';
import { AmountText } from './ui/AmountText';
import { Button } from './ui/Button';
import { Card } from './ui/Card';
import { Chip } from './ui/Chip';
import { MonthField, SelectField, TextField } from './ui/Fields';
import { HeroStat } from './ui/HeroStat';
import { Chevron } from './ui/icons';
import { ProgressBar } from './ui/ProgressBar';
import { Section } from './ui/Section';
import { afterSheetClose, Sheet } from './ui/Sheet';
import { StackBar } from './ui/StackBar';
import { Switch } from './ui/Switch';
import { useToast, type ShowToast } from './ui/Toast';
import type { PlanTotals } from '@/lib/plan';
import type { PlanGroup, PlanItem } from '@/lib/types';

type Option = { id: number; name: string };

export interface PlanData {
  ym: string;
  groups: PlanGroup[];
  totals: PlanTotals;
  /** 그 달 유동 생활비 실지출. 유동 그룹의 진행 막대가 쓴다 */
  spent: number;
  methods: Option[];
  loans: Option[];
  /** `?item=ID`로 들어오면 그 항목의 시트를 바로 연다 */
  focusItemId: number | null;
}

type ItemEdit = { group: PlanGroup; item: PlanItem | null };
/** 시트 하나의 상태. 닫아도 내용을 남겨 둔다 - 닫히는 애니메이션 동안 빈 시트가 내려가지 않게 */
type SheetState<T> = { value: T; open: boolean; n: number } | null;

/** 이름이 없는 항목 하나뿐인 그룹 = 단독 항목. 그룹 머리 대신 항목 줄 하나로 그린다 */
const isSolo = (g: PlanGroup) => g.items.length === 1 && !g.items[0].name;

const railOf = (g: PlanGroup) => `var(--r-${g.rail})`;

const payDayText = (d: number) => `매월 ${d === 32 ? '말일' : `${d}일`}`;

/** 읽었을 때 받침으로 끝나는 영문자·숫자(엘·엠·엔·알, 영·일·삼·육·칠·팔) */
const CLOSED = /[lmnr0136780]$/i;

/** 받침이 있으면 `을`, 없으면 `를`. 영문자·숫자는 읽는 소리로 고른다(`A` = 에이 → 를) */
export function objectJosa(word: string): string {
  const w = word.trim();
  const c = w.charCodeAt(w.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 === 0 ? '를' : '을';
  if (/[a-z0-9]$/i.test(w)) return CLOSED.test(w) ? '을' : '를';
  return '을';
}

/**
 * 되돌리기. 실패를 조용히 넘기지 않는다 - 되돌렸다고 믿었는데 지워진 채로 남는 것이 최악이다
 */
function undoWith(toast: ShowToast, fn: () => Promise<ActionResult<unknown>>) {
  return async () => {
    try {
      unwrap(await fn());
    } catch (e) {
      toast((e as Error).message);
    }
  };
}

function findItem(groups: PlanGroup[], id: number | null): ItemEdit | null {
  if (id === null) return null;
  for (const g of groups) {
    const item = g.items.find((it) => it.id === id);
    if (item) return { group: g, item };
  }
  return null;
}

/**
 * 계획. 이번 달 돈이 어디로 나가나, 그래서 잔액은.
 *
 * 줄은 두 종류뿐이다 - ⌄가 붙은 그룹 머리(탭 = 펼치기, 금액은 합계)와 ›가 붙은 항목(탭 = 시트).
 * 금액을 바로 고치는 칸은 펼친 그룹 안 세부항목에만 있다. 항목 줄은 줄 전체가 시트를
 * 여는 버튼이라 그 안에 입력칸을 또 두면 같은 줄에서 두 가지가 일어난다.
 */
export function PlanScreen({ ym, groups, totals, spent, methods, loans, focusItemId }: PlanData) {
  const toast = useToast();

  const [itemSheet, setItemSheet] = useState<SheetState<ItemEdit>>(null);
  const [groupSheet, setGroupSheet] = useState<SheetState<PlanGroup | null>>(null);
  // 모두 접은 채로 시작한다. 한 화면에 그룹 전체가 들어와야 무엇이 얼마인지 먼저 보인다.
  // 연결로 들어와 시트를 연 항목의 그룹만 펼친다
  const [open, setOpen] = useState<number[]>([]);

  const groupsRef = useRef(groups);
  useEffect(() => {
    groupsRef.current = groups;
  });

  /**
   * `?item=`으로 들어오면 주소에서 그것을 먼저 지우고, 그다음에 시트를 연다.
   * 시트는 열릴 때 history 항목을 하나 쌓는데(뒤로 가기 = 닫기), 연 뒤에 주소를 갈아끼우면
   * 그 항목이 덮여 시트가 자기 항목을 잃는다 - 닫아도 항목이 남고, 뒤로 가면 `?item=`으로
   * 돌아가 시트가 또 열린다. 지우기는 `router.replace`가 아니라 history를 바로 고친다 -
   * 서버에 다시 묻지 않고, 시트가 쌓기 전에 끝난다(Next가 searchParams를 맞춰 준다)
   */
  useEffect(() => {
    if (focusItemId === null) return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('item')) {
      url.searchParams.delete('item');
      window.history.replaceState(window.history.state, '', url.pathname + url.search);
    }
    const f = findItem(groupsRef.current, focusItemId);
    if (!f) return;
    const t = window.setTimeout(() => {
      setItemSheet((s) => ({ value: f, open: true, n: (s?.n ?? 0) + 1 }));
      if (!isSolo(f.group)) setOpen((o) => (o.includes(f.group.id) ? o : [...o, f.group.id]));
    }, 0);
    return () => window.clearTimeout(t);
  }, [focusItemId]);

  const openItem = (group: PlanGroup, item: PlanItem | null) =>
    setItemSheet((s) => ({ value: { group, item }, open: true, n: (s?.n ?? 0) + 1 }));
  const openGroup = (group: PlanGroup | null) =>
    setGroupSheet((s) => ({ value: group, open: true, n: (s?.n ?? 0) + 1 }));
  const closeItem = () => setItemSheet((s) => s && { ...s, open: false });
  const toggle = (id: number) =>
    setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));

  const income = groups.filter((g) => g.kind === 'income');
  const expense = groups.filter((g) => g.kind !== 'income');
  const parts = [...expense]
    .sort((a, b) => b.sum - a.sum)
    .map((g) => ({ value: g.sum, color: railOf(g), label: g.name }));

  const card = (g: PlanGroup) => (
    <GroupCard
      key={g.id}
      g={g}
      ym={ym}
      spent={spent}
      open={open.includes(g.id)}
      onToggle={() => toggle(g.id)}
      onItem={(it) => openItem(g, it)}
      onAdd={() => openItem(g, null)}
      onGroup={() => openGroup(g)}
      toast={toast}
    />
  );

  return (
    <main className="ui-screen plan">
      <Card>
        <HeroStat
          label="잔액"
          tone={totals.balance < 0 ? 'neg' : 'ok'}
          value={<AmountText value={totals.balance} unit="man" size="hero" />}
          sub={
            <>
              수입 <span className="num">{man(totals.income)}</span> − 지출{' '}
              <span className="num">{man(totals.expense)}</span>
            </>
          }
        >
          {parts.length > 0 && (
            <div className="pl-stack">
              <StackBar parts={parts} marker={totals.income} label="지출 구성과 수입 위치" />
            </div>
          )}
        </HeroStat>
      </Card>

      {income.length > 0 && (
        <Section
          title="수입"
          aside={<span className="num">{man(totals.income)}</span>}
          className="pl-sec"
        >
          <div className="pl-list">{income.map(card)}</div>
        </Section>
      )}

      <Section
        title={
          <>
            지출 <span className="num">{man(totals.expense)}</span>
          </>
        }
        aside="단위 만원"
        className="pl-sec"
      >
        <div className="pl-list">
          {expense.map(card)}
          <button type="button" className="pl-addg" onClick={() => openGroup(null)}>
            + 그룹 추가
          </button>
        </div>
      </Section>

      {itemSheet && (
        <ItemSheet
          key={itemSheet.n}
          open={itemSheet.open}
          ym={ym}
          group={itemSheet.value.group}
          item={itemSheet.value.item}
          loans={loans}
          onClose={closeItem}
          // 시트에서 시트로 갈 때는 앞 시트가 자기 history 항목을 걷은 뒤에 연다.
          // 겹쳐 열면 앞 항목이 남아 뒤로 가기를 한 번 더 눌러야 한다
          onAddSibling={(g) => {
            closeItem();
            afterSheetClose(() => openItem(g, null));
          }}
          onEditGroup={(g) => {
            closeItem();
            afterSheetClose(() => openGroup(g));
          }}
          toast={toast}
        />
      )}
      {groupSheet && (
        <GroupSheet
          key={groupSheet.n}
          open={groupSheet.open}
          group={groupSheet.value}
          methods={methods}
          onClose={() => setGroupSheet((s) => s && { ...s, open: false })}
          toast={toast}
        />
      )}
    </main>
  );
}

/* ── 그룹 카드 ─────────────────────────────────────────── */

function GroupCard({
  g,
  ym,
  spent,
  open,
  onToggle,
  onItem,
  onAdd,
  onGroup,
  toast,
}: {
  g: PlanGroup;
  ym: string;
  spent: number;
  open: boolean;
  onToggle: () => void;
  onItem: (it: PlanItem) => void;
  onAdd: () => void;
  onGroup: () => void;
  toast: ShowToast;
}) {
  const solo = isSolo(g);
  const bodyId = `pl-g-${g.id}`;
  const it = g.items[0];

  const sub = solo
    ? [g.method, g.isVariable ? '예산' : null, it.payDay ? payDayText(it.payDay) : null, it.memo]
        .filter(Boolean)
        .join(' · ')
    : [g.method, g.isVariable ? '예산' : `${g.items.length}개`].filter(Boolean).join(' · ');

  return (
    <Card flush className={'pl-card' + (open ? ' is-open' : '')}>
      <div className="pl-head">
        <span className="pl-dot" style={{ background: railOf(g) }} aria-hidden="true" />
        <span className="pl-main">
          {solo ? (
            <button type="button" className="pl-hit" onClick={() => onItem(it)}>
              {g.name}
            </button>
          ) : (
            <button
              type="button"
              className="pl-hit"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={onToggle}
            >
              {g.name}
            </button>
          )}
          {(sub || solo) && (
            <span className="pl-sub">
              {sub && <span>{sub}</span>}
              {solo && <ItemTags item={it} />}
            </span>
          )}
        </span>
        <AmountText
          value={g.sum}
          unit="man"
          suffix={false}
          size="head"
          className={'pl-sum' + (solo && it.skipped ? ' is-zero' : '')}
        />
        <Chevron dir={solo ? 'right' : open ? 'up' : 'down'} />
      </div>

      {!solo && open && (
        <div id={bodyId} className="pl-body">
          {g.items.map((item) => (
            <div className="pl-it" key={item.id}>
              <span className="pl-main">
                <button type="button" className="pl-hit" onClick={() => onItem(item)}>
                  {item.name ?? g.name}
                </button>
                <ItemMeta item={item} />
              </span>
              {/* 이 달만 바꾼 값과 건너뛴 달은 바로 고치지 않는다. 고치면 '이 달부터'가 되어
                  예외에 가려 화면에 안 보인다. 시트에서 고친다 */}
              {item.overridden ? (
                <span className={'pl-amt is-ro num' + (item.skipped ? ' is-zero' : '')}>
                  {man(item.amount)}
                </span>
              ) : (
                <AmountCell item={item} name={item.name ?? g.name} ym={ym} toast={toast} />
              )}
            </div>
          ))}
          <div className="pl-foot">
            <button type="button" onClick={onAdd}>
              + 세부항목
            </button>
            <button type="button" onClick={onGroup}>
              그룹 편집
            </button>
          </div>
        </div>
      )}

      {g.isVariable && <VarLine budget={g.sum} spent={spent} />}
    </Card>
  );
}

/** 세부항목의 둘째 줄 - `매월 12일 · 비고` + 꼬리표. 없으면 비운다 */
function ItemMeta({ item }: { item: PlanItem }) {
  const bits = [
    item.payDay ? payDayText(item.payDay) : null,
    item.memo,
    item.endYm ? `~${item.endYm.replace('-', '.')}` : null,
  ].filter(Boolean);
  const hasTags = item.accrues || item.loanSuggestion !== null || item.overridden;
  if (bits.length === 0 && !hasTags) return null;
  return (
    <span className="pl-sub">
      {bits.length > 0 && <span>{bits.join(' · ')}</span>}
      <ItemTags item={item} />
    </span>
  );
}

/** 꼬리표. `상환표`만 누를 수 있다 - 대출 화면에서 그 대출을 펼친다 */
function ItemTags({ item }: { item: PlanItem }) {
  return (
    <>
      {item.accrues && <Chip tone="accent">적립 {man(item.accrued)}만</Chip>}
      {item.loanSuggestion !== null && item.loanId !== null && (
        <Link className="pl-tag-link" href={`/wallet/loans?loan=${item.loanId}`}>
          <span className="num">{`상환표 ${won(item.loanSuggestion)}원`}</span>
        </Link>
      )}
      {item.skipped ? <Chip>건너뜀</Chip> : item.overridden ? <Chip>이 달만</Chip> : null}
    </>
  );
}

/**
 * 금액칸. 타이핑하는 동안 서버에 보내지 않고, 칸을 떠날 때 한 번 저장한다. **그 달부터** 적용된다.
 *
 * 값을 리액트 상태로 들고 있지 않는다. 서버가 새 값을 내려줄 때마다 상태를 되맞추는 effect가
 * 필요해진다. key로 다시 마운트하면 그 과정이 사라진다 - 값이 바뀌는 시점은 이미 포커스를 떠난 뒤다.
 */
function AmountCell({
  item,
  name,
  ym,
  toast,
}: {
  item: PlanItem;
  name: string;
  ym: string;
  toast: ShowToast;
}) {
  const [busy, setBusy] = useState(false);

  const commit = async (el: HTMLInputElement) => {
    const text = el.value.trim();
    // 비우고 나가면 취소다. 0은 손으로 0을 넣었을 때만 쓴다. 보이는 값 그대로면 쓰지 않는다 -
    // 만원 표시는 100원 단위라 다시 원으로 바꾸면 366,891이 366,900이 된다
    if (text === '' || text === man(item.amount)) {
      el.value = man(item.amount);
      return;
    }
    const next = manToWon(text);
    if (next === item.amount) {
      el.value = man(item.amount);
      return;
    }
    setBusy(true);
    try {
      unwrap(await setItemAmount(item.id, ym, next));
      // 칸을 떠나는 순간 '이 달부터' 바뀐다. 무엇이 언제부터 바뀌었는지 말하고 되돌릴 수 있게 한다 -
      // 스크롤하다 칸을 건드리고 떠나도 저장된다
      const prev = item.amount;
      toast(
        `${name} ${parseYm(ym).m}월부터 ${man(next)}만`,
        undoWith(toast, () => setItemAmount(item.id, ym, prev)),
      );
    } catch (e) {
      el.value = man(item.amount);
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <input
      key={item.amount}
      className={'pl-amt num' + (item.amount === 0 ? ' is-zero' : '')}
      inputMode="decimal"
      enterKeyHint="done"
      aria-label={`${name} 금액 (만원)`}
      defaultValue={man(item.amount)}
      disabled={busy}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => void commit(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

/**
 * 유동 그룹의 금액은 '쓸 계획'이 아니라 예산이다. 안 쓰면 남는다는 차이를 막대 하나로 보여준다.
 * 누르면 기록으로 간다 - 계획 → 기록은 결론 → 근거 방향이다.
 */
function VarLine({ budget, spent }: { budget: number; spent: number }) {
  // 남은/넘은 생활비는 어느 화면에서나 같은 말로 쓴다(`budgetState`)
  const state = budgetState(budget - spent);
  return (
    <Link className="pl-var" href="/wallet/log">
      <ProgressBar value={spent} max={budget} label="유동 예산 사용" />
      <span className="pl-var-l">
        <b className="num">{man1(spent)}</b>만 씀 ·{' '}
        <b className={'num' + (state.over ? ' neg' : '')}>{state.text}</b>
      </span>
    </Link>
  );
}

/* ── 항목 시트 ─────────────────────────────────────────── */

const PAY_DAYS = [
  { value: 0, label: '없음' },
  ...Array.from({ length: 31 }, (_, i) => ({ value: i + 1, label: `${i + 1}일` })),
  { value: 32, label: '말일' },
];

function ItemSheet({
  open,
  ym,
  group,
  item,
  loans,
  onClose,
  onAddSibling,
  onEditGroup,
  toast,
}: {
  open: boolean;
  ym: string;
  group: PlanGroup;
  item: PlanItem | null;
  loans: Option[];
  onClose: () => void;
  onAddSibling: (g: PlanGroup) => void;
  onEditGroup: (g: PlanGroup) => void;
  toast: ShowToast;
}) {
  const isNew = item === null;
  const solo = isSolo(group);
  const { m } = parseYm(ym);
  const startAmount = man(item?.amount ?? 0);

  const [name, setName] = useState(item?.name ?? '');
  const [amount, setAmount] = useState(startAmount);
  // 칸에 보이는 글자와 그 글자가 뜻하는 정확한 원. 만원 칸은 100원 단위라 상환표 366,891원을
  // 넣으면 36.69로 보인다. 그 글자를 손대지 않고 저장하면 정확한 원을 보낸다
  const [exact, setExact] = useState({ text: startAmount, won: item?.amount ?? 0 });
  const putExact = (v: number) => {
    setAmount(man(v));
    setExact({ text: man(v), won: v });
  };
  const [payDay, setPayDay] = useState(item?.payDay ?? 0);
  const [startYm, setStartYm] = useState<string | null>(item?.startYm ?? null);
  const [endYm, setEndYm] = useState<string | null>(item?.endYm ?? null);
  const [memo, setMemo] = useState(item?.memo ?? '');
  const [accrues, setAccrues] = useState(item?.accrues ?? false);
  const [onlyThis, setOnlyThis] = useState(item?.overridden ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const label = item?.name ?? (isNew ? '세부항목 추가' : group.name);
  const suggestion = item?.loanSuggestion ?? null;
  const loanName = loans.find((l) => l.id === item?.loanId)?.name;

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const wonNow = amount.trim() === exact.text ? exact.won : manToWon(amount);
  // 금액을 바꾸면 '이 달만'인지 '이 달부터'인지가 버튼에 그대로 적힌다
  const amountChanged = !isNew && wonNow !== item.regularAmount;
  const saveLabel =
    onlyThis && !isNew ? `${m}월만 저장` : amountChanged ? `${m}월부터 저장` : '저장';

  const save = () =>
    run(async () => {
      const payload = {
        id: item?.id ?? null,
        groupId: group.id,
        name: name.trim() ? name.trim() : isNew ? '새 항목' : (item?.name ?? null),
        amount: wonNow,
        payDay: payDay || null,
        startYm,
        endYm,
        memo: memo.trim() || null,
        accrues,
        loanId: item?.loanId ?? null,
        onlyThisMonth: onlyThis && !isNew,
        ym,
      };
      unwrap(await saveItem(payload));
      onClose();
      toast(
        onlyThis && !isNew
          ? `${m}월에만 ${man(wonNow)}만`
          : amountChanged
            ? `${m}월부터 ${man(wonNow)}만`
            : '저장했습니다',
      );
    });

  const remove = () =>
    run(async () => {
      if (!item) return;
      const what = item.name ?? group.name;
      // 단독 항목은 그룹 자체다. 항목만 지우면 빈 그룹이 남아 화면에서 사라지고 되살릴 수 없다
      if (group.items.length === 1) {
        unwrap(await archiveGroup(group.id));
        onClose();
        toast(
          `${what}${objectJosa(what)} 지웠습니다`,
          undoWith(toast, () => restoreGroup(group.id)),
        );
      } else {
        unwrap(await archiveItem(item.id));
        onClose();
        toast(
          `${what}${objectJosa(what)} 지웠습니다`,
          undoWith(toast, () => restoreItem(item.id)),
        );
      }
    });

  const skip = () =>
    run(async () => {
      if (!item) return;
      unwrap(await skipItemThisMonth(item.id, ym));
      onClose();
      // 이 달만 바꾼 금액이 있던 항목은 되돌리면 그 금액까지 지워진다. 그때는 되돌리기를 두지 않는다
      toast(
        `${m}월은 건너뜁니다`,
        item.overridden ? undefined : undoWith(toast, () => clearOverride(item.id, ym)),
      );
    });

  const unskip = () =>
    run(async () => {
      if (!item) return;
      unwrap(await clearOverride(item.id, ym));
      onClose();
      toast(`${m}월에도 냅니다`);
    });

  const del = !isNew && (
    <button type="button" className="pl-del" onClick={remove} disabled={busy}>
      삭제
    </button>
  );

  // 건너뛴 달의 항목은 건너뛰기를 먼저 푼다. 그 상태로 저장하면 건너뛰기가 조용히 풀린다
  if (item?.skipped) {
    return (
      <Sheet
        open={open}
        onClose={onClose}
        title={label}
        headAside={del}
        footer={
          <SheetFoot error={error}>
            <Button variant="secondary" onClick={onClose}>
              닫기
            </Button>
            <Button onClick={unskip} busy={busy} busyLabel="저장 중">
              건너뛰기 취소
            </Button>
          </SheetFoot>
        }
      >
        <div className="pl-form">
          <p className="pl-skipped">
            <Chip>건너뜀</Chip> {m}월
          </p>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={label}
      headAside={del}
      footer={
        <SheetFoot error={error}>
          <Button variant="secondary" onClick={onClose}>
            취소
          </Button>
          <Button onClick={save} busy={busy} busyLabel="저장 중">
            {saveLabel}
          </Button>
        </SheetFoot>
      }
    >
      <div className="pl-form">
        <TextField
          label="이름"
          value={name}
          maxLength={12}
          placeholder={solo ? group.name : '예: 넷플릭스'}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="pl-two">
          <TextField
            label="금액 (만원)"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <SelectField label="결제일" value={payDay} options={PAY_DAYS} onChange={setPayDay} />
        </div>
        {/* 금액과 바로 붙여 둔다. 이 달만인지 이 달부터인지는 금액에 대한 결정이다 */}
        {!isNew && (
          <Switch
            label={`이 달만 수정 (${m}월)`}
            checked={onlyThis}
            onChange={(next) => {
              setOnlyThis(next);
              // 끄면 평소 금액(예외가 없을 때의 그 달 금액)으로 돌아간다. 안 그러면 저장할 때
              // 예외 금액이 '이 달부터'의 금액이 된다. 저장하기 전에는 서버에 아무것도 쓰지 않는다
              if (!next && item?.overridden && amount === startAmount) {
                putExact(item.regularAmount);
              }
            }}
          />
        )}
        {suggestion !== null && (
          <Button variant="secondary" block onClick={() => putExact(suggestion)}>
            {loanName ? `${loanName} ` : ''}상환표 {won(suggestion)}원 넣기
          </Button>
        )}
        <div className="pl-two">
          <MonthField
            label="시작월"
            value={startYm}
            onChange={setStartYm}
            max={endYm ?? undefined}
            clearable
          />
          <MonthField
            label="종료월"
            value={endYm}
            onChange={setEndYm}
            min={startYm ?? undefined}
            clearable
          />
        </div>
        <TextField
          label="비고"
          value={memo}
          maxLength={40}
          placeholder="예: 폰, 유튜브"
          onChange={(e) => setMemo(e.target.value)}
        />
        <Switch label="적립 표시" checked={accrues} onChange={setAccrues} />
        {!isNew && (
          <Button variant="ghost" size="sm" onClick={skip} disabled={busy}>
            {m}월 건너뛰기
          </Button>
        )}
        {solo && !isNew && (
          <div className="pl-two">
            <Button variant="secondary" size="sm" onClick={() => onAddSibling(group)}>
              + 세부항목
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onEditGroup(group)}>
              그룹 편집
            </Button>
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** 시트 아래 버튼 줄. 오류는 버튼 바로 위에 - 토스트는 시트가 열려 있으면 화면 위쪽이라 안 보인다 */
function SheetFoot({ error, children }: { error: string | null; children: React.ReactNode }) {
  return (
    <>
      {error && (
        <p className="pl-error" role="alert">
          {error}
        </p>
      )}
      <div className="pl-sheetfoot">{children}</div>
    </>
  );
}

/* ── 그룹 시트 ─────────────────────────────────────────── */

function GroupSheet({
  open,
  group,
  methods,
  onClose,
  toast,
}: {
  open: boolean;
  group: PlanGroup | null;
  methods: Option[];
  onClose: () => void;
  toast: ShowToast;
}) {
  const [name, setName] = useState(group?.name ?? '');
  const [methodId, setMethodId] = useState(group?.methodId ?? 0);
  const [kind, setKind] = useState<'income' | 'expense'>(group?.kind ?? 'expense');
  const [isVariable, setIsVariable] = useState(group?.isVariable ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(async () => {
      unwrap(
        await saveGroup({
          id: group?.id ?? null,
          name,
          methodId: methodId || null,
          isVariable: kind === 'expense' && isVariable,
          kind,
        }),
      );
      onClose();
      toast('저장했습니다');
    });

  const remove = () =>
    run(async () => {
      if (!group) return;
      unwrap(await archiveGroup(group.id));
      onClose();
      toast(
        `${group.name}${objectJosa(group.name)} 지웠습니다`,
        undoWith(toast, () => restoreGroup(group.id)),
      );
    });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={group ? group.name : '그룹 추가'}
      headAside={
        group && (
          <button type="button" className="pl-del" onClick={remove} disabled={busy}>
            삭제
          </button>
        )
      }
      footer={
        <SheetFoot error={error}>
          <Button variant="secondary" onClick={onClose}>
            취소
          </Button>
          <Button onClick={save} busy={busy} busyLabel="저장 중">
            저장
          </Button>
        </SheetFoot>
      }
    >
      <div className="pl-form">
        <TextField
          label="이름"
          value={name}
          maxLength={12}
          placeholder="예: 생활비 고정"
          onChange={(e) => setName(e.target.value)}
        />
        {!group && (
          <SelectField
            label="종류"
            value={kind}
            options={[
              { value: 'expense' as const, label: '지출' },
              { value: 'income' as const, label: '수입' },
            ]}
            onChange={setKind}
          />
        )}
        <SelectField
          label="지급 수단"
          value={methodId}
          options={[
            { value: 0, label: '없음' },
            ...methods.map((x) => ({ value: x.id, label: x.name })),
          ]}
          onChange={setMethodId}
        />
        {kind === 'expense' && (
          <Switch label="유동 예산" checked={isVariable} onChange={setIsVariable} />
        )}
      </div>
    </Sheet>
  );
}
