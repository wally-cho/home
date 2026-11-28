'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { WALLET } from '@/lib/areas';
import { today } from '@/lib/month';
import { EntrySheet, type EntryDraft } from './EntrySheet';
import { useShellMonth } from './shell/month';
import { useRegisterQuick } from './shell/quick';
import { useToast } from './ui/Toast';
import type { CategoryRow, EntryRow } from '@/lib/types';

/** 영역 표의 `WALLET.quick.sheet`. 허브와 가계부의 `[+]`가 이 키로 연다 - 키는 표 한 곳에만 있다 */
export const ENTRY_SHEET = WALLET.quick!.sheet;

/** 영역 레이아웃이 읽어 넘기는 기록 시트의 재료 */
export interface EntryContextData {
  /** 입력 화면에 보일 카테고리(숨긴 것 제외). 설정의 순서 그대로 */
  categories: CategoryRow[];
  methods: { id: number; name: string }[];
  /** 최근 쓴 카테고리 순서. 기본 선택에만 쓴다 - 자리는 바꾸지 않는다 */
  order: number[];
  /** 계획의 유동 예산 그룹이 쓰는 수단. 새 기록의 기본값이다 */
  defaultMethodId: number | null;
  /** 카테고리별 자주 쓴 메모. 메모칸에 포커스가 가면 칩으로 뜬다 */
  memos?: Record<number, string[]>;
  /** 서버가 읽은 달의 유동 예산 잔여. 화면이 더 정확한 값을 알리면 그것을 쓴다 */
  budget: { ym: string; left: number } | null;
}

export interface EntryApi {
  /** 새 기록. 날짜를 주면 그 날로, 안 주면 화면이 고른 날, 아니면 보고 있는 달의 오늘(지난 달이면 1일) */
  openNew: (date?: string) => void;
  openEdit: (e: EntryRow) => void;
  /** 화면이 아는 그 달의 유동 예산 잔여를 알린다. null이면 지운다 */
  reportBudget: (ym: string | null, left?: number) => void;
  /**
   * 화면에서 고른 날(기록 화면의 격자). 보고 있는 달 안이면 `[+]`가 그 날로 연다.
   * null이면 고른 날 없음
   */
  reportDate: (ymd: string | null) => void;
}

const Ctx = createContext<EntryApi>({
  openNew: () => {},
  openEdit: () => {},
  reportBudget: () => {},
  reportDate: () => {},
});

export const useEntry = () => useContext(Ctx);

/**
 * 화면이 그 달의 유동 예산 잔여를 기록 시트에 알린다. 화면이 사라지면 지운다 -
 * 남겨두면 다른 탭에서 넣은 기록이 힌트에 반영되지 않는다(서버가 새로 준 값보다 옛 값이 이긴다)
 */
export function useReportBudget(ym: string, left: number) {
  const { reportBudget } = useEntry();
  useEffect(() => {
    reportBudget(ym, left);
    return () => reportBudget(null);
  }, [reportBudget, ym, left]);
}

/**
 * 화면이 고른 날을 기록 시트에 알린다. 화면이 사라지면 지운다 -
 * 다른 탭에서 누른 `[+]`가 엉뚱한 날로 열리지 않게
 */
export function useReportDate(ymd: string | null) {
  const { reportDate } = useEntry();
  useEffect(() => {
    reportDate(ymd);
    return () => reportDate(null);
  }, [reportDate, ymd]);
}

const isPromise = (v: unknown): v is Promise<EntryContextData | null> =>
  !!v && typeof (v as { then?: unknown }).then === 'function';

/**
 * `[+]`는 가계부 어디서나, 그리고 허브의 빠른 실행 줄에서도 같은 시트를 연다. 시트는
 * 영역 레이아웃(또는 허브)에 하나만 있고, 화면은 `useEntry()`로 열기만 한다.
 * 셸은 빠른 실행 등록부의 키(`entry`)로 연다 - 셸은 가계부를 모른다.
 *
 * 재료는 약속(Promise)으로 받는다. 화면과 허브 카드가 재료를 기다리지 않고 먼저 그려지고,
 * 재료를 못 읽어도 화면은 멀쩡하다(그때 `[+]`는 토스트로 말한다). 재료가 오기 전에 누르면
 * 오는 즉시 연다.
 *
 * 오늘은 누르는 순간 기기 시계(KST)로 정한다. 서버가 레이아웃을 그린 날을 쓰면, 밤새 열어둔
 * 앱에서 아침에 넣은 기록이 어제(1일이면 지난달)로 들어간다.
 *
 * 금액을 넣은 채로 닫으면 그 초안을 기억했다가 다음 `[+]`에 그대로 연다(메모리만).
 * 확인 모달을 띄우지 않는다.
 */
export function EntryProvider({
  data,
  ym: ymProp,
  children,
}: {
  data: EntryContextData | Promise<EntryContextData | null>;
  /** 보고 있는 달. 없으면 상단 바의 달, 그것도 없으면(허브) 이번 달 */
  ym?: string;
  children: React.ReactNode;
}) {
  const toast = useToast();
  const shellYm = useShellMonth();
  const ym = ymProp ?? shellYm ?? today().ym;
  // undefined = 오는 중, null = 못 읽음
  const [loaded, setLoaded] = useState<EntryContextData | null | undefined>(
    isPromise(data) ? undefined : data,
  );
  if (!isPromise(data) && loaded !== data) setLoaded(data);
  const [draft, setDraft] = useState<EntryDraft | null>(null);
  const [screenBudget, setScreenBudget] = useState<{ ym: string; left: number } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const kept = useRef<EntryDraft | null>(null);
  const waiting = useRef<{ date?: string } | null>(null);
  const live = useRef({ data: loaded, ym, picked, toast });
  useEffect(() => {
    live.current = { data: loaded, ym, picked, toast };
  });

  const openNew = useCallback((date?: string) => {
    const { data: d, ym: viewYm, picked: day, toast: say } = live.current;
    if (d === undefined) {
      waiting.current = { date };
      return;
    }
    if (d === null) {
      say('기록 시트를 불러오지 못했습니다');
      return;
    }
    const target = date ?? (day && day.slice(0, 7) === viewYm ? day : undefined);
    const memo = kept.current;
    // 기억한 초안은 날짜를 고르지 않았거나 같은 날일 때만 연다 - 다른 날을 골랐는데 옛 날짜로 저장되면 안 된다
    if (memo && (!target || target === memo.occurredOn)) {
      kept.current = null;
      setDraft(memo);
      return;
    }
    const t = today();
    const visible = new Set(d.categories.map((c) => c.id));
    const recent = d.order.find((id) => visible.has(id));
    setDraft({
      id: null,
      amount: '',
      categoryId: recent ?? d.categories[0]?.id ?? 0,
      methodId: d.defaultMethodId,
      // 날짜를 주면 그 날, 화면이 그 달 안의 날을 골라 두었으면 그 날,
      // 아니면 이번 달이면 오늘, 다른 달이면 1일
      occurredOn: target ?? (viewYm === t.ym ? t.ymd : `${viewYm}-01`),
      memo: '',
    });
  }, []);

  const onLoad = useCallback(
    (d: EntryContextData | null) => {
      setLoaded(d);
      live.current = { ...live.current, data: d };
      const w = waiting.current;
      waiting.current = null;
      if (w) openNew(w.date);
    },
    [openNew],
  );

  // 재료가 오면 받는다. 렌더를 멈추지 않는다(Suspense를 쓰지 않는다) - 화면은 이미 그려져 있다
  useEffect(() => {
    if (!isPromise(data)) return;
    let alive = true;
    data.then(
      (d) => alive && onLoad(d),
      () => alive && onLoad(null),
    );
    return () => {
      alive = false;
    };
  }, [data, onLoad]);

  const openEdit = useCallback((e: EntryRow) => {
    setDraft({
      id: e.id,
      amount: String(e.amount),
      categoryId: e.category_id,
      methodId: e.method_id,
      occurredOn: e.occurred_on,
      memo: e.memo ?? '',
      origAmount: Number(e.amount),
    });
  }, []);

  const reportBudget = useCallback((bym: string | null, left = 0) => {
    setScreenBudget((prev) =>
      bym === null
        ? null
        : prev && prev.ym === bym && prev.left === left
          ? prev
          : { ym: bym, left },
    );
  }, []);

  const reportDate = useCallback((ymd: string | null) => setPicked(ymd), []);

  const openQuick = useCallback(() => openNew(), [openNew]);
  useRegisterQuick(ENTRY_SHEET, openQuick);

  const api = useMemo(
    () => ({ openNew, openEdit, reportBudget, reportDate }),
    [openNew, openEdit, reportBudget, reportDate],
  );

  const draftYm = draft?.occurredOn.slice(0, 7);
  const budgetLeft =
    draftYm && screenBudget?.ym === draftYm
      ? screenBudget.left
      : draftYm && loaded?.budget?.ym === draftYm
        ? loaded.budget.left
        : null;

  return (
    <Ctx.Provider value={api}>
      {children}
      <EntrySheet
        draft={draft}
        setDraft={setDraft}
        onDismiss={() => {
          kept.current = draft && draft.id === null && Number(draft.amount) > 0 ? draft : null;
          setDraft(null);
        }}
        categories={loaded?.categories ?? []}
        methods={loaded?.methods ?? []}
        memos={loaded?.memos}
        budgetLeft={budgetLeft}
      />
    </Ctx.Provider>
  );
}
