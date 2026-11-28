'use client';

import Link from 'next/link';
import { useState } from 'react';
import { areaBySlug, type Area } from '@/lib/areas';
import { Sheet, useSheetLeave } from '../ui/Sheet';
import { Chevron, CHECK } from '../ui/icons';
import { AreaTile } from './AreaTile';
import { ICONS } from '../icons';
import { Wordmark } from './Wordmark';

/**
 * 영역 사이 이동은 상단 왼쪽의 이 버튼 하나다. 어느 화면에서든 같은 자리.
 * 영역이 하나여도 나온다 - 허브라는 두 번째 목적지가 언제나 있다.
 *
 * 시트: 맨 위 `home` 줄(허브로), 그 아래 영역 타일 4열 격자(서비스 설정의 순서),
 * 맨 아래 `서비스 설정 ›`(구성원 이름·색과 영역 순서가 거기 있다 - 영역 순서만 말하면 이름·색을
 * 바꾸러 가는 사람이 누르지 않는다). 타일에 상태 줄을 넣지 않는다 - 상태는 허브의 일이고,
 * 스위치는 빨리 고르는 곳이라 글자가 적어야 한다.
 */
export function AreaSwitch({
  area,
  areas,
  ym,
}: {
  area: Area | null;
  areas: string[];
  /** 지금 달. 달을 쓰는 영역으로 갈 때 `?m=`으로 싣는다 - 영역을 오가도 같은 달을 본다 */
  ym?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const list = areas.map((s) => areaBySlug(s)).filter((a): a is Area => !!a);
  // 숨긴 영역에 주소로 들어와 있어도 지금 영역은 보이게 둔다
  if (area && !list.some((a) => a.slug === area.slug)) list.push(area);
  const close = () => setOpen(false);

  return (
    <>
      <button
        type="button"
        className="ui-switch-btn"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={area ? `${area.name}, 영역 바꾸기` : '영역 바꾸기'}
      >
        {area && <AreaTile area={area} size={24} />}
        <span>{area?.name ?? 'home'}</span>
        <Chevron />
      </button>

      <Sheet open={open} onClose={close} title="이동">
        <SwitchBody area={area} list={list} ym={ym} close={close} />
      </Sheet>
    </>
  );
}

/**
 * 시트 안의 링크들. 누르면 시트가 쌓은 history 항목을 새 화면이 갈아끼운다(`replace` +
 * `useSheetLeave`) - 뒤로 가기는 이동 전 화면으로 간다.
 */
function SwitchBody({
  area,
  list,
  ym,
  close,
}: {
  area: Area | null;
  list: Area[];
  ym?: string | null;
  close: () => void;
}) {
  const leave = useSheetLeave();
  const go = () => {
    leave();
    close();
  };
  return (
    <>
      {/* 허브로 가는 길. 영역 안에서 처음 화면으로 돌아가는 유일한 길이라 눌러지는 줄로 보이게 한다 */}
      <Link
        href="/"
        replace
        className="ui-switch-home"
        aria-current={area ? undefined : 'page'}
        onClick={go}
      >
        <span className="ui-areatile is-36 is-home" aria-hidden="true">
          <svg viewBox="0 0 24 24">{ICONS.home}</svg>
        </span>
        <span className="ui-switch-home-name">
          처음 화면
          <Wordmark />
        </span>
        {area ? (
          <span className="ui-switch-go" aria-hidden="true">
            ›
          </span>
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden="true" className="ui-switch-check">
            {CHECK}
          </svg>
        )}
      </Link>
      <div className="ui-switch-grid">
        {list.map((a) => (
          <Link
            key={a.slug}
            href={ym && a.axis === 'month' ? `/${a.slug}?m=${ym}` : `/${a.slug}`}
            replace
            className="ui-switch-tile"
            aria-current={a.slug === area?.slug ? 'page' : undefined}
            onClick={go}
          >
            <AreaTile area={a} size={52} current={a.slug === area?.slug} />
            <span>{a.name}</span>
          </Link>
        ))}
      </div>
      <Link href="/settings" replace className="ui-switch-more" onClick={go}>
        서비스 설정 ›
      </Link>
    </>
  );
}
