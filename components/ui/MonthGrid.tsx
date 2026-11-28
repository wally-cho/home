'use client';

import { useRef, useState } from 'react';
import { daysInMonth, firstDow, parseYm, today as todayKst } from '@/lib/month';

const DOW = ['일', '월', '화', '수', '목', '금', '토'];

/** 이만큼 밀면 옆 달로 넘어간다 */
export const SWIPE_PX = 50;
/** 손가락을 따라오는 최대 거리. 밀 수 있다는 것만 보이면 된다 */
const FOLLOW_PX = 24;

export interface DayCellProps {
  day: number;
  label: string;
  today?: boolean;
  selected?: boolean;
  future?: boolean;
  sunday?: boolean;
  className?: string;
  onSelect?: (day: number) => void;
  children?: React.ReactNode;
}

/** 달력 칸 하나. 상태는 클래스로만 바뀐다 - 오늘(연두 바탕), 선택(안쪽 테두리), 미래(흐린 날짜) */
export function DayCell({
  day,
  label,
  today,
  selected,
  future,
  sunday,
  className,
  onSelect,
  children,
}: DayCellProps) {
  const cls =
    'ui-day' +
    (today ? ' is-today' : '') +
    (selected ? ' is-sel' : '') +
    (future ? ' is-fut' : '') +
    (sunday ? ' is-sun' : '') +
    (className ? ' ' + className : '');
  return (
    <button
      type="button"
      className={cls}
      aria-label={label}
      aria-pressed={selected}
      onClick={() => onSelect?.(day)}
    >
      <span className="ui-day-n num">{day}</span>
      {children}
    </button>
  );
}

/**
 * 두 달력(가계부·일정)이 함께 쓰는 월 격자.
 *
 * 좌우로 밀면 옆 달로 간다(`onSwipe`). 화살표 버튼은 두지 않는다 - 뒤로 가기와 모양이
 * 겹친다. 세로로 더 많이 움직였으면 무시한다, 안 그러면 스크롤하려다 달이 넘어간다.
 */
export function MonthGrid({
  ym,
  today,
  selected,
  onSelect,
  renderCell,
  cellLabel,
  cellClass,
  onSwipe,
  footer,
  className,
}: {
  ym: string;
  /** 오늘(YYYY-MM-DD). 서버가 KST로 만든 값을 넘긴다 */
  today?: string;
  selected?: number | null;
  onSelect?: (day: number) => void;
  renderCell?: (day: number) => React.ReactNode;
  /** 칸의 이름. 기본은 `11월 12일 토요일` */
  cellLabel?: (day: number, base: string) => string;
  cellClass?: (day: number) => string | undefined;
  onSwipe?: (delta: 1 | -1) => void;
  /** 격자 아래(범례) */
  footer?: React.ReactNode;
  className?: string;
}) {
  const t = today ?? todayKst().ymd;
  const tYm = t.slice(0, 7);
  const tDay = Number(t.slice(8, 10));
  const { m } = parseYm(ym);
  const lead = firstDow(ym);
  const dim = daysInMonth(ym);

  const [dx, setDx] = useState(0);
  const from = useRef<{ x: number; y: number } | null>(null);

  const swipe = onSwipe
    ? {
        onTouchStart: (e: React.TouchEvent) => {
          const p = e.touches[0];
          from.current = { x: p.clientX, y: p.clientY };
        },
        onTouchMove: (e: React.TouchEvent) => {
          const s = from.current;
          if (!s) return;
          const p = e.touches[0];
          const x = p.clientX - s.x;
          const y = p.clientY - s.y;
          if (Math.abs(x) < Math.abs(y)) return setDx(0);
          setDx(Math.max(-FOLLOW_PX, Math.min(FOLLOW_PX, x)));
        },
        onTouchEnd: (e: React.TouchEvent) => {
          const s = from.current;
          from.current = null;
          setDx(0);
          if (!s) return;
          const p = e.changedTouches[0];
          const x = p.clientX - s.x;
          const y = p.clientY - s.y;
          if (Math.abs(x) < SWIPE_PX || Math.abs(x) < Math.abs(y) * 1.5) return;
          // 왼쪽으로 밀면 다음 달. 종이를 넘기는 방향이다
          onSwipe(x < 0 ? 1 : -1);
        },
        // 전화가 오거나 시스템이 터치를 가져가면 끝 이벤트 없이 끝난다. 격자가 밀린 채로 남지 않게
        onTouchCancel: () => {
          from.current = null;
          setDx(0);
        },
      }
    : {};

  return (
    <div className={'ui-month' + (className ? ' ' + className : '')} {...swipe}>
      <div className="ui-month-dow" aria-hidden="true">
        {DOW.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div
        className={'ui-month-grid' + (dx ? ' is-following' : '')}
        style={dx ? { transform: `translateX(${dx}px)` } : undefined}
      >
        {Array.from({ length: lead }, (_, i) => (
          <span key={`v${i}`} className="ui-day is-void" aria-hidden="true" />
        ))}
        {Array.from({ length: dim }, (_, i) => {
          const d = i + 1;
          const dow = (lead + i) % 7;
          const base = `${m}월 ${d}일 ${DOW[dow]}요일`;
          return (
            <DayCell
              key={d}
              day={d}
              label={cellLabel ? cellLabel(d, base) : base}
              today={ym === tYm && d === tDay}
              selected={selected === d}
              future={ym > tYm || (ym === tYm && d > tDay)}
              sunday={dow === 0}
              className={cellClass?.(d)}
              onSelect={onSelect}
            >
              {renderCell?.(d)}
            </DayCell>
          );
        })}
      </div>
      {footer}
    </div>
  );
}
