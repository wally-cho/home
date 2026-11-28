'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { hrefOf, type Area, type AreaTab } from '@/lib/areas';
import { ICONS } from '../icons';
import { PLUS } from '../ui/icons';

/**
 * 하단 네비 - 지금 영역의 화면들. 영역 목록으로 쓰지 않는다(그건 상단 스위치).
 * 칸은 `lib/areas.ts`의 표에서 오므로 영역을 붙여도 여기는 안 고친다.
 *
 * 탭은 `<Link>`다 - 프리페치되고, 누른 순간 그 탭을 활성으로 그린다. 서버 응답을
 * 기다리지 않는다. 불투명 배경이고 `backdrop-filter`를 쓰지 않는다.
 * 시트가 열리면 내려간다(`body.sheet-open .ui-nav`).
 */
export function BottomNav({
  area,
  ym,
  onQuick,
}: {
  area: Area;
  /** 지금 달. 있으면 탭 주소에 `?m=`으로 싣는다 - 쿠키가 그 사이 만료돼도 같은 달이 열린다 */
  ym?: string | null;
  onQuick?: () => void;
}) {
  const pathname = usePathname();
  const [pending, setPending] = useState<string | null>(null);
  const [seen, setSeen] = useState(pathname);
  // 이동이 끝나면 낙관적 표시를 걷는다
  if (seen !== pathname) {
    setSeen(pathname);
    setPending(null);
  }
  const current = pending ?? pathname;

  // [+]는 가운데다. 왼쪽과 오른쪽에 반씩 나눠 놓는다
  const half = Math.ceil(area.tabs.length / 2);
  const quick = area.quick && onQuick;
  const cols = area.tabs.length + (quick ? 1 : 0);

  const tab = (t: AreaTab) => {
    const href = hrefOf(area, t);
    const active = current === href;
    return (
      <Link
        key={t.seg}
        href={ym ? `${href}?m=${ym}` : href}
        className="ui-navtab"
        aria-current={active ? 'page' : undefined}
        onClick={() => {
          if (href !== pathname) setPending(href);
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {ICONS[t.icon]}
        </svg>
        {t.label}
      </Link>
    );
  };

  return (
    <nav className="ui-nav" aria-label={`${area.name} 화면`}>
      <div className="ui-nav-in" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
        {area.tabs.slice(0, half).map(tab)}
        {quick && (
          <span className="ui-nav-plus">
            <button type="button" onClick={onQuick} aria-label={area.quick?.label}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {PLUS}
              </svg>
            </button>
          </span>
        )}
        {area.tabs.slice(half).map(tab)}
      </div>
    </nav>
  );
}
