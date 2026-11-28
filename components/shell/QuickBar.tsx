'use client';

import { QUICK_MAX, type QuickAction } from '@/lib/areas';
import { PLUS } from '../ui/icons';
import { useQuick } from './quick';

/**
 * 바닥에 고정된 빠른 실행 줄 - 허브(그리고 탭이 하나인데 빠른 실행이 있는 영역).
 * 하나면 꽉 찬 주 버튼, 둘·셋이면 같은 폭으로 나누고 첫 번째만 주 버튼.
 * 셋이면 `+`를 빼고 글자만 둔다 - 360px 기기에서 칸이 약 104px라 아이콘 + `생활비 기록`이 두 줄로 꺾인다.
 * 누르면 지금 화면 위에서 그 시트를 연다 - 영역으로 이동하지 않는다.
 */
export function QuickBar({ actions }: { actions: QuickAction[] }) {
  const quick = useQuick();
  const list = actions.slice(0, QUICK_MAX);
  if (list.length === 0) return null;
  return (
    <div className={'ui-quickbar' + (list.length >= 3 ? ' is-text' : '')}>
      <div className="ui-quickbar-in">
        {list.map((a, i) => (
          <button
            key={a.sheet}
            type="button"
            className={'ui-btn ' + (i === 0 ? 'is-primary' : 'is-secondary')}
            onClick={() => quick.open(a.sheet)}
          >
            {list.length < 3 && (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {PLUS}
              </svg>
            )}
            {a.label}
          </button>
        ))}
      </div>
    </div>
  );
}
