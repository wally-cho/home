'use client';

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/* 입력과 편집은 전부 바텀시트다. 별도 화면으로 밀어내지 않는다 -
   화면 이동이 없으면 뒤로 가기와 월 이동이 헷갈릴 일도 없다. */

/**
 * 열려 있는 시트의 수. 한 화면에 시트가 여럿이라 세어야 한다 - 하나를 닫을 때
 * 다른 것이 아직 열려 있으면 네비를 도로 올리면 안 된다.
 */
let openSheets = 0;

/**
 * 시트가 열려 있는 동안 `body`에 표시를 남긴다. 하단 네비가 그것을 보고 내려가고,
 * 토스트는 화면 위쪽으로 자리를 옮긴다.
 *
 * 네비를 z-index로 덮지 않고 내리는 이유: 네비는 스크림에 막혀 어차피 안 눌리고,
 * iOS는 합성 레이어로 올라간 요소를 z-index와 상관없이 위에 그린 적이 있다.
 */
export function useSheetOpen(open: boolean) {
  useEffect(() => {
    if (!open) return;
    openSheets += 1;
    document.body.classList.add('sheet-open');
    return () => {
      openSheets -= 1;
      if (openSheets === 0) document.body.classList.remove('sheet-open');
    };
  }, [open]);
}

/** history 항목 이름표. 시트마다 다르다 - 겹친 시트도 각자 자기 항목만 본다 */
let sheetSeq = 0;

type HistoryState = Record<string, unknown> & { __sheet?: string };
const topSheet = () => (window.history.state as HistoryState | null)?.__sheet;

const LeaveCtx = createContext<() => void>(() => {});

/**
 * 시트 안에서 다른 화면으로 가는 링크가 누르기 직전에 부른다. 그 링크는 `replace`로 간다 -
 * 시트가 쌓아 둔 history 항목을 새 화면이 갈아끼우므로, 시트가 닫히며 뒤로 한 칸 가지 않는다.
 * 안 그러면 "뒤로 + 앞으로"가 겹쳐 엉뚱한 화면에 내린다.
 */
export const useSheetLeave = () => useContext(LeaveCtx);

/**
 * 뒤로 가기가 시트를 닫는다(안드로이드 뒤로 버튼, iOS 가장자리 스와이프).
 *
 * 열릴 때 지금 주소 그대로 history 항목을 하나 쌓는다. Next가 쓰는 history.state를 펼쳐 넣어
 * 라우터가 그 항목을 자기 것으로 알아본다(같은 화면으로 복원한다). 뒤로 가기로 그 항목에서
 * 벗어나면(`popstate`) 시트를 닫는다. 버튼·스크림·끌기·저장으로 닫히면 우리 항목이 맨 위일 때만
 * `history.back()`으로 걷는다 - 링크로 떠나는 중이면(`useSheetLeave`) 그대로 둔다.
 *
 * 걷기는 한 박자 늦춘다. 개발 모드의 Strict Mode가 효과를 지웠다 바로 다시 붙이는데, 그때마다
 * 뒤로 갔다 다시 쌓으면 다시 쌓은 항목에서 popstate가 와서 시트가 저절로 닫힌다.
 */
function useSheetHistory(open: boolean, onCloseRef: React.RefObject<() => void>) {
  const entry = useRef<{ id: string; timer?: number } | null>(null);
  const leaving = useRef(false);
  const leave = useCallback(() => {
    leaving.current = true;
  }, []);

  useEffect(() => {
    if (!open) return;
    let id: string;
    if (entry.current?.timer !== undefined) {
      // 지웠다 바로 다시 붙은 경우 - 쌓아 둔 항목을 그대로 쓴다
      window.clearTimeout(entry.current.timer);
      id = entry.current.id;
      entry.current = { id };
    } else {
      sheetSeq += 1;
      id = `sheet-${sheetSeq}`;
      const state = (window.history.state as HistoryState | null) ?? {};
      window.history.pushState({ ...state, __sheet: id }, '');
      entry.current = { id };
      leaving.current = false;
    }
    let popped = false;
    const onPop = () => {
      if (topSheet() === id) return;
      popped = true;
      onCloseRef.current?.();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (popped || leaving.current) {
        leaving.current = false;
        entry.current = null;
        return;
      }
      const timer = window.setTimeout(() => {
        entry.current = null;
        if (topSheet() === id) window.history.back();
      }, 0);
      entry.current = { id, timer };
    };
  }, [open, onCloseRef]);

  return leave;
}

/**
 * 시트를 닫은 뒤에 할 일(주로 `router.replace`). 시트가 자기 history 항목을 걷는 뒤로 가기가
 * 끝난 다음에 해야 갈아끼우기가 원래 화면의 항목에 떨어진다. 걷을 항목이 없으면 곧 한다.
 */
export function afterSheetClose(fn: () => void, waitMs = 300) {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    window.removeEventListener('popstate', run);
    fn();
  };
  window.addEventListener('popstate', run);
  window.setTimeout(run, waitMs);
}

/** 닫히는 애니메이션 길이(`--dur-sheet-out`). 그동안 내용을 그대로 둔다 */
export const SHEET_OUT_MS = 220;
/** 이만큼 끌어내리면 닫는다 */
const DRAG_CLOSE_PX = 80;
/** 이 속도(px/ms)보다 빠르게 튕기면 거리와 상관없이 닫는다 */
const FLICK_SPEED = 0.5;

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** 머리줄 제목. 넣으면 시트의 이름(aria-labelledby)이 된다 */
  title?: React.ReactNode;
  /** 제목 오른쪽(삭제·꼬리표 같은 것) */
  headAside?: React.ReactNode;
  /** 제목을 시트가 그리지 않을 때, 이름이 될 요소의 id */
  labelledBy?: string;
  /** 언제나 보이는 아래 버튼 줄. 본문만 스크롤된다 */
  footer?: React.ReactNode;
  /** 최대 높이를 화면 거의 전부로(기록 시트). 다른 시트는 90dvh */
  tall?: boolean;
  className?: string;
  children?: React.ReactNode;
}

/**
 * 바텀시트.
 *
 * - 닫히는 동안 내용을 그대로 둔다. 부모가 닫으면서 내용을 비워도 마지막 내용으로 내려간다
 * - 손잡이·머리줄(또는 `data-sheet-drag`가 붙은 요소)을 80px 넘게 끌거나 튕기면 닫힌다
 * - 열리면 `data-autofocus` 요소(없으면 시트)로 포커스를 옮기고, 닫히면 연 자리로 돌린다
 * - 키보드가 올라오면(`visualViewport`) 그만큼 시트를 들어 올린다(`--kb`)
 * - 뒤로 가기가 시트를 닫는다(`useSheetHistory`)
 */
export function Sheet({
  open,
  onClose,
  title,
  headAside,
  labelledBy,
  footer,
  tall,
  className,
  children,
}: SheetProps) {
  useSheetOpen(open);
  const titleId = useId();
  const [mounted, setMounted] = useState(open);
  const [kb, setKb] = useState(0);
  const [drag, setDrag] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const [kept, setKept] = useState<{
    children: React.ReactNode;
    footer: React.ReactNode;
    title: React.ReactNode;
  }>({ children, footer, title });
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const leave = useSheetHistory(open, onCloseRef);

  // 열리면 그 즉시 그린다. 닫히면 애니메이션이 끝난 뒤에 걷는다
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open || !mounted) return;
    const t = window.setTimeout(() => setMounted(false), SHEET_OUT_MS);
    return () => window.clearTimeout(t);
  }, [open, mounted]);

  // 닫히는 동안에는 열려 있던 때의 마지막 내용을 쓴다. 열려 있는 동안 계속 적어둔다
  if (open && (kept.children !== children || kept.footer !== footer || kept.title !== title)) {
    setKept({ children, footer, title });
  }
  const shown = open ? { children, footer, title } : kept;

  // 포커스 이동과 복귀
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    const el = panel.current;
    const target = el?.querySelector<HTMLElement>('[data-autofocus]') ?? el;
    target?.focus({ preventScroll: true });
    return () => {
      const back = opener.current as HTMLElement | null;
      if (back && typeof back.focus === 'function' && document.contains(back)) {
        back.focus({ preventScroll: true });
      }
    };
  }, [open]);

  // Esc로 닫기
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // 키보드 높이. 시트는 화면 아래에 붙어 있어서 키보드가 그 위를 덮는다
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!open || !vv) return;
    const update = () =>
      setKb(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      setKb(0);
    };
  }, [open]);

  // 끌어내려 닫기
  const start = useRef<{ y: number; t: number; id: number; active: boolean } | null>(null);
  const onPointerDown = useCallback((e: React.PointerEvent) => {
    const target = e.target as HTMLElement;
    if (!target.closest('[data-sheet-drag]')) return;
    start.current = { y: e.clientY, t: performance.now(), id: e.pointerId, active: false };
  }, []);
  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    const dy = e.clientY - s.y;
    // 탭과 구분한다 - 6px 넘게 움직여야 끌기다
    if (!s.active && dy > 6) {
      s.active = true;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    }
    if (s.active) setDrag(Math.max(0, dy));
  }, []);
  const onPointerEnd = useCallback((e: React.PointerEvent) => {
    const s = start.current;
    start.current = null;
    if (!s || !s.active) return;
    const dy = e.clientY - s.y;
    const speed = dy / Math.max(1, performance.now() - s.t);
    setDrag(0);
    if (dy > DRAG_CLOSE_PX || speed > FLICK_SPEED) onCloseRef.current();
  }, []);

  if (!mounted || typeof document === 'undefined') return null;

  const nameId = shown.title ? titleId : labelledBy;

  return createPortal(
    <div className="ui-sheet-root" data-state={open ? 'open' : 'closing'}>
      <div className="ui-scrim" onClick={onClose} aria-hidden="true" />
      <div
        ref={panel}
        className={
          'ui-sheet' +
          (tall ? ' is-tall' : '') +
          (drag ? ' is-dragging' : '') +
          (className ? ' ' + className : '')
        }
        role="dialog"
        aria-modal="true"
        aria-labelledby={nameId}
        tabIndex={-1}
        style={
          {
            '--kb': `${kb}px`,
            transform: drag ? `translateY(${drag}px)` : undefined,
          } as React.CSSProperties
        }
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <div className="ui-sheet-grab" data-sheet-drag aria-hidden="true">
          <span />
        </div>
        {shown.title && (
          <div className="ui-sheet-head" data-sheet-drag>
            <h2 id={titleId}>{shown.title}</h2>
            {headAside}
          </div>
        )}
        <LeaveCtx.Provider value={leave}>
          <div className="ui-sheet-body">{shown.children}</div>
          {shown.footer && <div className="ui-sheet-foot">{shown.footer}</div>}
        </LeaveCtx.Provider>
      </div>
    </div>,
    document.body,
  );
}
