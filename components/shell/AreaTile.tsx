import { ICONS } from '../icons';
import type { Area } from '@/lib/areas';

/**
 * 영역의 아이콘 타일. 영역 식별색(`hue`) 바탕이다 - 허브 카드, 영역 스위치, 서비스 설정에서만
 * 쓴다. 영역 안 화면에는 영역 색을 쓰지 않는다.
 */
export function AreaTile({
  area,
  size = 36,
  current,
}: {
  area: Pick<Area, 'icon' | 'hue'>;
  size?: 24 | 36 | 52;
  /** 지금 있는 영역(스위치 시트). 2px 테두리 */
  current?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={`ui-areatile ${area.hue} is-${size}` + (current ? ' is-current' : '')}
    >
      <svg viewBox="0 0 24 24">{ICONS[area.icon]}</svg>
    </span>
  );
}
