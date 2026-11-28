'use client';

import { IconButton } from './IconButton';

/** 마지막으로 가져온 때. 몇 분 전인지가 궁금한 값이라 절대시각으로 두지 않는다 */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return '아직 안 가져옴';
  // DB의 DATETIME은 UTC로 들어 있고 문자열에 시간대가 없다
  const at = new Date(
    /[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso.replace(' ', 'T') + 'Z',
  ).getTime();
  const m = Math.floor((now - at) / 60000);
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  return `${Math.floor(h / 24)}일 전`;
}

/** 일정 동기화 줄 - `가람 3시간 전 · 나래 1일 전` + 새로고침(44x44) */
export function SyncStatus({
  sources,
  onRefresh,
  busy,
  now,
}: {
  sources: { owner: string; synced_at: string | null }[];
  onRefresh: () => void;
  busy?: boolean;
  now?: number;
}) {
  return (
    <div className="ui-sync">
      <span>{sources.map((s) => `${s.owner} ${ago(s.synced_at, now)}`).join(' · ')}</span>
      <IconButton
        label="지금 가져오기"
        aria-busy={busy || undefined}
        disabled={busy}
        spin={busy}
        onClick={onRefresh}
        icon={<path d="M20 12a8 8 0 11-2.3-5.6M20 4v5h-5" />}
      />
    </div>
  );
}
