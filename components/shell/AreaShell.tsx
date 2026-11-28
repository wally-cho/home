'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { areaBySlug, hasNav, pathsOf, AREAS, type Area } from '@/lib/areas';
import { ToastProvider } from '../ui/Toast';
import { TopBar } from './TopBar';
import { BottomNav } from './BottomNav';
import { QuickBar } from './QuickBar';
import { MonthCtx, rememberMonth, useResolvedMonth } from './month';
import { useRefreshOnNewDay } from './newDay';
import { QuickProvider, useQuick } from './quick';
import { resyncPush } from '../platform/push-client';

export { useShellMonth } from './month';

/**
 * 영역의 뼈대 - 상단 바, 하단 네비, 토스트, 빠른 실행 등록부. 영역 레이아웃(`AreaLayout`)이
 * 한 번만 그린다. 탭을 오가도 다시 마운트되지 않는다 - 네비가 깜빡이지 않고 시트의 초안도 남는다.
 *
 * 셸은 어느 영역인지에 따라 갈라지지 않는다. 모든 것을 영역 표(`lib/areas.ts`)에서 읽는다:
 * 탭이 하나면 네비가 없고, 빠른 실행이 있으면 `[+]`가 그 키의 시트를 연다(시트는 레이아웃이
 * children 쪽에 넣어 등록한다).
 *
 * 설정 화면(탭이 아닌 경로)에는 상단 바와 네비를 그리지 않는다. 설정은 `완료`로 나가는 화면이다.
 *
 * 월: 레이아웃은 `searchParams`를 못 받는다. 셸은 서버의 `pickYm`과 같은 원본(URL의 `?m=`,
 * 쿠키 `wm`, 이번 달)을 같은 순서로 읽는다 - 따로 기억하지 않아서 서버가 그린 달과 어긋나지 않는다.
 * 탭과 스위치 타일은 지금 달을 `?m=`에 실어 보낸다.
 */
export function AreaShell({
  areaSlug,
  areas,
  initialYm,
  todayYm,
  children,
}: {
  areaSlug: string;
  /** 서비스 설정 순서의 보이는 영역 slug들(영역 스위치) */
  areas?: string[];
  initialYm: string;
  todayYm: string;
  children: React.ReactNode;
}) {
  const area = areaBySlug(areaSlug) ?? AREAS[0];
  const pathname = usePathname();
  const param = useSearchParams().get('m');
  const ym = useResolvedMonth(param, initialYm);
  const isTab = pathsOf(area).includes(pathname);
  useRefreshOnNewDay();
  // 알림을 받는 기기면 앱을 열 때마다 구독을 서버에 다시 맞춘다(권한은 묻지 않는다)
  useEffect(() => {
    void resyncPush();
  }, []);

  // 월 쿠키는 1시간 산다. 영역 화면을 열 때마다 연장한다
  useEffect(() => {
    if (area.axis === 'month') rememberMonth(ym);
  }, [area.axis, ym, pathname]);

  return (
    <ToastProvider>
      <QuickProvider>
        <MonthCtx.Provider value={area.axis === 'month' ? ym : null}>
          {isTab && (
            <TopBar
              area={area}
              areas={areas ?? AREAS.map((a) => a.slug)}
              ym={ym}
              todayYm={todayYm}
            />
          )}
          <div className={'area-body' + (isTab && !hasNav(area) ? ' is-navless' : '')}>
            {children}
          </div>
          {isTab && <AreaBottom area={area} ym={area.axis === 'month' ? ym : null} />}
        </MonthCtx.Provider>
      </QuickProvider>
    </ToastProvider>
  );
}

/** 탭이 둘 이상이면 하단 네비(+ 가운데 `[+]`), 하나뿐이고 빠른 실행이 있으면 바닥 고정 버튼 */
function AreaBottom({ area, ym }: { area: Area; ym: string | null }) {
  const quick = useQuick();
  const q = area.quick;
  if (hasNav(area))
    return <BottomNav area={area} ym={ym} onQuick={q ? () => quick.open(q.sheet) : undefined} />;
  return q ? <QuickBar actions={[q]} /> : null;
}
