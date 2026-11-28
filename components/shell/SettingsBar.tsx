'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { areaOfPath } from '@/lib/areas';
import { useShellMonth } from './month';

/**
 * 설정 화면의 맨 위 줄 - 제목과 `완료`. 설정에는 하단 네비가 없다.
 * 설정은 영역마다 따로다 - 어느 영역의 설정인지를 제목이 말하고, `완료`는 그 영역의 첫 탭으로
 * 돌아간다. 서비스 설정(`/settings`)의 `완료`는 허브로.
 */
export function SettingsBar({ title }: { title: string }) {
  const pathname = usePathname();
  const area = areaOfPath(pathname);
  const ym = useShellMonth();
  return (
    <header className="ui-topbar is-settings">
      <h1 className="ui-topbar-title">{title}</h1>
      <span className="ui-topbar-sp" />
      <Link className="ui-done" href={area ? `/${area.slug}${ym ? `?m=${ym}` : ''}` : '/'}>
        완료
      </Link>
    </header>
  );
}
