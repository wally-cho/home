'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { settingsHrefOf, type Area } from '@/lib/areas';
import { parseYm } from '@/lib/month';
import { Chevron, GEAR } from '../ui/icons';
import { afterSheetClose } from '../ui/Sheet';
import { MonthPickerSheet } from './MonthPickerSheet';
import { AreaSwitch } from './AreaSwitch';
import { useGoMonth } from './month';

/**
 * 영역 화면 맨 위 한 줄. 왼쪽에 고르는 것들(영역 스위치, 그 영역이 달을 쓰면 월),
 * 오른쪽에 설정. 화면 이름은 두지 않는다 - 하단 탭바가 맡는다.
 *
 * `오늘`은 이번 달이 아닐 때만 나온다. 톱니는 그 영역에 설정이 있을 때만 - 눌러도 아무 일이
 * 없는 버튼을 두지 않는다.
 */
export function TopBar({
  area,
  areas,
  ym,
  todayYm,
}: {
  area: Area;
  /** 서비스 설정 순서의 보이는 영역들(스위치 시트) */
  areas: string[];
  ym: string;
  todayYm: string;
}) {
  const goMonth = useGoMonth();
  const [pickMonth, setPickMonth] = useState(false);
  const [sentinel, scrolled] = useScrolled();
  const { y, m } = parseYm(ym);
  // 영역 이름이 앞에 붙으면 '2026년 9월'은 한 줄을 넘는다. 올해면 달만 적는다
  const monthLabel = y === Number(todayYm.slice(0, 4)) ? `${m}월` : `${y}년 ${m}월`;
  const settings = settingsHrefOf(area);

  return (
    <>
      <div ref={sentinel} className="ui-topbar-sentinel" aria-hidden="true" />
      <header className={'ui-topbar' + (scrolled ? ' is-scrolled' : '')}>
        <AreaSwitch area={area} areas={areas} ym={area.axis === 'month' ? ym : null} />
        {area.axis === 'month' && (
          <button
            type="button"
            className="ui-pick is-sub"
            onClick={() => setPickMonth(true)}
            aria-haspopup="dialog"
            aria-label={`${y}년 ${m}월, 월 바꾸기`}
          >
            <span className="num">{monthLabel}</span>
            <Chevron />
          </button>
        )}
        <span className="ui-topbar-sp" />
        {area.axis === 'month' && ym !== todayYm && (
          <button type="button" className="ui-today" onClick={() => goMonth(todayYm)}>
            <span>오늘</span>
          </button>
        )}
        {settings && (
          <Link href={settings} className="ui-iconbtn" aria-label={`${area.name} 설정`}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {GEAR}
            </svg>
          </Link>
        )}
      </header>

      {area.axis === 'month' && (
        <MonthPickerSheet
          open={pickMonth}
          ym={ym}
          onClose={() => setPickMonth(false)}
          onPick={(next) => {
            setPickMonth(false);
            // 시트의 history 항목이 걷힌 다음 그 자리를 새 달로 갈아끼운다
            afterSheetClose(() => goMonth(next));
          }}
        />
      )}
    </>
  );
}

/** 스크롤하면 바 아래에 선을 붙인다. 맨 위에서는 캔버스와 한 면이다 */
export function useScrolled(): [React.RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setOn(!e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, on];
}
