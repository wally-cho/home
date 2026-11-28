import 'server-only';
import { db, BOOK_ID, type Db } from '../db';
import { NOTIFY_KINDS, type NotifyKind } from './kinds';

/**
 * 알림 설정 읽기. 행이 없으면 종류의 기본값이다. 서비스 설정은 lib/notify/state.ts의 `getNotifyState`를,
 * 틱은 `prefsForKind`를 읽는다.
 */

export type NotifyPrefState = {
  key: string;
  area: string;
  label: string;
  type: 'daily' | 'event';
  enabled: boolean;
  atMin: number | null;
  days: number | null;
};

type PrefRow = { kind: string; enabled: number; at_min: number | null; days: number | null };

function stateOf(kind: NotifyKind, row: PrefRow | undefined): NotifyPrefState {
  const base = { key: kind.key, area: kind.area, label: kind.label, type: kind.type };
  if (kind.type === 'event') {
    return { ...base, enabled: row ? Number(row.enabled) === 1 : kind.defaultOn, atMin: null, days: null };
  }
  return {
    ...base,
    enabled: row ? Number(row.enabled) === 1 : kind.defaultOn,
    atMin: row?.at_min ?? kind.defaultAt,
    days: row?.days ?? kind.defaultDays,
  };
}

/** 한 사람의 종류 전부(표 순서) */
export async function prefsOf(kakaoId: string, d: Db = db): Promise<NotifyPrefState[]> {
  const rows = await d.query<PrefRow>(
    `SELECT kind, enabled, at_min, days FROM notify_pref WHERE book_id = ? AND kakao_id = ?`,
    [BOOK_ID, kakaoId],
  );
  return NOTIFY_KINDS.map((k) => stateOf(k, rows.find((r) => r.kind === k.key)));
}

/** 한 종류를 사람들마다. 틱이 부른다 - 행이 없는 사람은 기본값 */
export async function prefsForKind(
  kind: NotifyKind,
  people: string[],
  d: Db = db,
): Promise<{ kakaoId: string; pref: NotifyPrefState }[]> {
  const rows = await d.query<PrefRow & { kakao_id: string }>(
    `SELECT kakao_id, kind, enabled, at_min, days FROM notify_pref WHERE book_id = ? AND kind = ?`,
    [BOOK_ID, kind.key],
  );
  return people.map((kakaoId) => ({
    kakaoId,
    pref: stateOf(
      kind,
      rows.find((r) => r.kakao_id === kakaoId),
    ),
  }));
}
