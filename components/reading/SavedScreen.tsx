'use client';

import { useEffect, useRef, useState } from 'react';
import { restoreReading, unsaveReading } from '@/lib/actions';
import type { SavedItem } from '@/lib/reading/read';
import { unwrap } from '@/lib/result';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Section } from '../ui/Section';
import { TOAST_MS, useToast } from '../ui/Toast';
import { useFreshIds } from '../ui/useFreshIds';
import { ArticleRow } from './ArticleRow';
import { SAVED_PAGE, kstYmd, runs, savedDayTitle, savedTime, utcMs } from './format';

/** 보관 해제한 줄이 접히는 시간. 할 일의 체크처럼 머물지 않는다 - 바로 되돌릴 수 있다 */
const COLLAPSE_MS = 200;
/** 되돌린 줄이 반짝이는 시간(`--dur-flash`) */
const FLASH_MS = 900;

const bySaved = (a: SavedItem, b: SavedItem) =>
  utcMs(b.savedAt) - utcMs(a.savedAt) || b.id - a.id;

/**
 * 보관 `/reading/saved`. 내가 보관한 글(피드 글 + 링크 저장), 보관한 날로 묶고 최근 보관이 위.
 * 보관 해제 = 줄이 접히고 5초 되돌리기. 되돌리면 원래 보관 시각 그대로 같은 자리에 돌아와 반짝인다.
 * 보관한 글은 자동으로 사라지지 않는다.
 */
export function SavedScreen({ items, today }: { items: SavedItem[]; today: string }) {
  const toast = useToast();
  const [shown, setShown] = useState(SAVED_PAGE);
  const [leaving, setLeaving] = useState<Set<number>>(new Set());
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const [flash, setFlash] = useState<Set<number>>(new Set());
  // 서버 목록에서 빠졌어도 그릴 사본 - 접히는 동안, 되돌리기가 서버에 닿기 전
  const [keep, setKeep] = useState<Map<number, SavedItem>>(new Map());
  const timers = useRef(new Map<number, number>());
  // 되돌리기 토스트가 떠 있는 줄. 그동안은 마지막 줄을 풀어도 빈 상태를 띄우지 않는다 -
  // `보관한 글이 없습니다`가 뜬 화면에서 되돌리기를 누르면 줄이 어디서 왔는지 알 수 없다
  const [undoable, setUndoable] = useState<Set<number>>(new Set());
  const windows = useRef(new Map<number, number>());

  useEffect(() => {
    const all = timers.current;
    const open = windows.current;
    return () => {
      all.forEach((t) => window.clearTimeout(t));
      open.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  const closeWindow = (id: number) => {
    const t = windows.current.get(id);
    if (t !== undefined) window.clearTimeout(t);
    windows.current.delete(id);
    setUndoable((s) => drop(s, id));
  };

  const fresh = useFreshIds(items.map((a) => ({ id: a.id, sig: a.savedAt })));

  const add = <T,>(s: Set<T>, v: T) => new Set(s).add(v);
  const drop = <T,>(s: Set<T>, v: T) => {
    const n = new Set(s);
    n.delete(v);
    return n;
  };
  const setCopy = (a: SavedItem | null, id: number) =>
    setKeep((m) => {
      const n = new Map(m);
      if (a) n.set(id, a);
      else n.delete(id);
      return n;
    });
  const clear = (id: number) => {
    const t = timers.current.get(id);
    if (t !== undefined) window.clearTimeout(t);
    timers.current.delete(id);
  };

  const restore = async (a: SavedItem) => {
    clear(a.id);
    closeWindow(a.id);
    setCopy(a, a.id);
    setLeaving((s) => drop(s, a.id));
    setHidden((s) => drop(s, a.id));
    setFlash((s) => add(s, a.id));
    timers.current.set(
      a.id,
      window.setTimeout(() => {
        timers.current.delete(a.id);
        setFlash((s) => drop(s, a.id));
      }, FLASH_MS),
    );
    try {
      unwrap(await restoreReading(a.id));
    } catch (e) {
      setHidden((s) => add(s, a.id));
      setCopy(null, a.id);
      toast((e as Error).message || '되돌리지 못했습니다');
    }
  };

  const unsave = async (a: SavedItem) => {
    if (leaving.has(a.id) || hidden.has(a.id)) return;
    clear(a.id);
    setCopy(a, a.id);
    setFlash((s) => drop(s, a.id));
    setLeaving((s) => add(s, a.id));
    timers.current.set(
      a.id,
      window.setTimeout(() => {
        timers.current.delete(a.id);
        setHidden((s) => add(s, a.id));
        setLeaving((s) => drop(s, a.id));
        setCopy(null, a.id);
      }, COLLAPSE_MS),
    );
    try {
      unwrap(await unsaveReading(a.id));
      closeWindow(a.id);
      setUndoable((s) => add(s, a.id));
      windows.current.set(
        a.id,
        window.setTimeout(() => closeWindow(a.id), TOAST_MS),
      );
      toast('보관을 풀었습니다', () => void restore(a));
    } catch (e) {
      clear(a.id);
      setLeaving((s) => drop(s, a.id));
      setHidden((s) => drop(s, a.id));
      toast((e as Error).message || '보관을 풀지 못했습니다');
    }
  };

  const ids = new Set(items.map((a) => a.id));
  const list = [...items, ...[...keep.values()].filter((a) => !ids.has(a.id))]
    .sort(bySaved)
    .filter((a) => !hidden.has(a.id));
  const groups = runs(list.slice(0, shown).map((item) => ({ item, group: kstYmd(item.savedAt) })));

  return (
    <main className="ui-screen reading">
      {list.length === 0 && undoable.size === 0 && (
        <Card>
          <p className="ui-empty-line">보관한 글이 없습니다</p>
        </Card>
      )}

      {groups.map((g) => (
        <Section key={g.key} title={savedDayTitle(g.key, today)}>
          <Card flush>
            {g.list.map((a) => (
              <ArticleRow
                key={a.id}
                article={a}
                time={savedTime(a)}
                saved={!leaving.has(a.id)}
                leaving={leaving.has(a.id)}
                flash={flash.has(a.id) || fresh.has(a.id)}
                onToggleSave={() => void unsave(a)}
              />
            ))}
          </Card>
        </Section>
      ))}

      {list.length > shown && (
        <Button
          variant="text"
          className="reading-more"
          onClick={() => setShown((n) => n + SAVED_PAGE)}
        >
          더 보기
        </Button>
      )}
    </main>
  );
}
