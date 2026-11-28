'use client';

import { useState } from 'react';
import { parseYm, ymOf } from '@/lib/month';
import { Sheet } from '../ui/Sheet';
import { IconButton } from '../ui/IconButton';
import { NEXT, PREV } from '../ui/icons';

/** 월 고르기. 해를 넘기고 12달 중 하나를 누른다. 좌우 화살표로 달을 넘기지 않는다 */
export function MonthPickerSheet({
  open,
  ym,
  onClose,
  onPick,
}: {
  open: boolean;
  ym: string;
  onClose: () => void;
  onPick: (ym: string) => void;
}) {
  const { y, m } = parseYm(ym);
  const [year, setYear] = useState(y);
  // 열 때마다 보고 있는 해에서 시작한다
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setYear(y);
  }

  return (
    <Sheet open={open} onClose={onClose} title="월 선택">
      <div className="ui-ynav">
        <IconButton label="이전 해" icon={PREV} onClick={() => setYear(year - 1)} />
        <b className="num">{year}</b>
        <IconButton label="다음 해" icon={NEXT} onClick={() => setYear(year + 1)} />
      </div>
      <div className="ui-mgrid">
        {Array.from({ length: 12 }, (_, i) => i + 1).map((mm) => (
          <button
            key={mm}
            type="button"
            className="ui-mcell num"
            aria-pressed={year === y && mm === m}
            onClick={() => onPick(ymOf(year, mm))}
          >
            {mm}월
          </button>
        ))}
      </div>
    </Sheet>
  );
}
