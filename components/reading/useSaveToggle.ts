'use client';

import { useRef, useState } from 'react';
import { saveReading, unsaveReading } from '@/lib/actions';
import { unwrap } from '@/lib/result';
import { useToast } from '../ui/Toast';

/**
 * 보관 버튼. 누른 순간 낙관적으로 바뀌고 서버에 보낸다. 실패하면 되돌리고 토스트.
 * 서버가 새 목록을 주면(`saved`가 바뀌면) 낙관적 값을 버리고 서버를 믿는다.
 */
export function useSaveToggle(items: { id: number; saved: boolean }[]) {
  const toast = useToast();
  const [over, setOver] = useState<Map<number, boolean>>(new Map());
  const [seen, setSeen] = useState(items);
  const busy = useRef(new Set<number>());
  if (seen !== items) {
    setSeen(items);
    setOver(new Map());
  }

  const isSaved = (a: { id: number; saved: boolean }) => over.get(a.id) ?? a.saved;

  const put = (id: number, v: boolean | null) =>
    setOver((m) => {
      const n = new Map(m);
      if (v === null) n.delete(id);
      else n.set(id, v);
      return n;
    });

  const toggle = async (a: { id: number; saved: boolean }) => {
    if (busy.current.has(a.id)) return;
    busy.current.add(a.id);
    const next = !isSaved(a);
    put(a.id, next);
    try {
      unwrap(next ? await saveReading(a.id) : await unsaveReading(a.id));
    } catch (e) {
      put(a.id, null);
      toast((e as Error).message || (next ? '보관하지 못했습니다' : '보관을 풀지 못했습니다'));
    } finally {
      busy.current.delete(a.id);
    }
  };

  return { isSaved, toggle };
}
