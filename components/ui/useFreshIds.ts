'use client';

import { useState } from 'react';

type Item = { id: number; sig: string };

/**
 * 방금 생기거나 바뀐 줄의 id. 저장하고 시트가 닫히면 뒤 목록에서 그 줄이 연두로 반짝인다.
 * 처음 그릴 때는 아무것도 반짝이지 않는다. 기록 액션이 id를 돌려주지 않아도 된다 -
 * 앞 렌더와 비교한다.
 *
 * `scope`(보통 그 달)가 바뀌면 기준을 새로 잡는다. 안 그러면 달을 넘길 때 새 달의 모든 줄이
 * "처음 보는 줄"이 되어 한꺼번에 반짝인다 - 방금 저장했다는 신호가 소음이 된다.
 */
export function useFreshIds(items: Item[], scope = ''): Set<number> {
  const key = items.map((i) => `${i.id}:${i.sig}`).join('|');
  const [state, setState] = useState(() => ({
    scope,
    key,
    known: new Map(items.map((i) => [i.id, i.sig])),
    fresh: new Set<number>(),
  }));
  if (state.scope !== scope) {
    setState({ scope, key, known: new Map(items.map((i) => [i.id, i.sig])), fresh: new Set() });
  } else if (state.key !== key) {
    const fresh = new Set<number>();
    for (const i of items) if (state.known.get(i.id) !== i.sig) fresh.add(i.id);
    const known = new Map(state.known);
    for (const i of items) known.set(i.id, i.sig);
    setState({ scope, key, known, fresh });
  }
  return state.scope === scope ? state.fresh : new Set();
}
