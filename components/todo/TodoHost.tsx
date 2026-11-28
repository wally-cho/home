'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname } from 'next/navigation';
import { TODO } from '@/lib/areas';
import type { TodoRow } from '@/lib/todo';
import { useRegisterQuick } from '../shell/quick';
import { useToast } from '../ui/Toast';
import { TodoSheet, type OpenBrief, type TodoDraft } from './TodoSheet';
import type { Member, RepeatRule } from './format';

/** 영역 표의 `TODO.quick.sheet`. 허브와 할 일의 `[+]`가 이 키로 연다 */
export const TODO_SHEET = TODO.quick!.sheet;

export interface TodoContextData {
  members: Member[];
  /** 보는 사람의 카카오 회원번호 - `나`를 가른다 */
  me: string | null;
  /** 열린 할 일 - 같은 제목을 또 넣으려 하면 시트가 알린다 */
  open?: OpenBrief[];
}

export interface TodoApi {
  /** 새 할 일. 담당 기본값은 화면이 알린 필터(없으면 같이) */
  openNew: () => void;
  openEdit: (t: TodoRow) => void;
  /**
   * 요약의 필터가 정한 담당 기본값. 보고 있던 목록에 바로 나타나야 들어간 것이 확인된다.
   * undefined면 기본(같이)
   */
  reportAssignee: (a: string | null | undefined) => void;
}

const Ctx = createContext<TodoApi>({
  openNew: () => {},
  openEdit: () => {},
  reportAssignee: () => {},
});

export const useTodo = () => useContext(Ctx);

/** 화면이 담당 기본값을 알린다. 화면이 사라지면 지운다 */
export function useReportAssignee(a: string | null | undefined) {
  const { reportAssignee } = useTodo();
  useEffect(() => {
    reportAssignee(a);
    return () => reportAssignee(undefined);
  }, [reportAssignee, a]);
}

/** 새 할 일의 기본값: 같이 · 기한 없음 · 반복 없음(제목만 치고 저장하는 가장 짧은 길) */
const blank = (a: string | null | undefined): TodoDraft => ({
  id: null,
  title: '',
  memo: '',
  assignee: a ?? null,
  due: null,
  repeat: null,
  done: false,
});

const isPromise = (v: unknown): v is Promise<TodoContextData | null> =>
  !!v && typeof (v as { then?: unknown }).then === 'function';

/**
 * 할 일 시트의 호스트. 할 일 영역 레이아웃과 허브에 하나씩 있고, `[+]`와 허브의 `+ 할 일 추가`가
 * 빠른 실행 등록부의 키(`todo`)로 연다. 재료(구성원·나)는 약속으로 받아 화면을 막지 않는다.
 */
export function TodoProvider({
  data,
  children,
}: {
  data: TodoContextData | Promise<TodoContextData | null>;
  children: React.ReactNode;
}) {
  const toast = useToast();
  const [loaded, setLoaded] = useState<TodoContextData | null | undefined>(
    isPromise(data) ? undefined : data,
  );
  if (!isPromise(data) && loaded !== data) setLoaded(data);
  const [draft, setDraft] = useState<TodoDraft | null>(null);
  const [assignee, setAssignee] = useState<string | null | undefined>(undefined);
  const waiting = useRef(false);
  // 저장하지 않고 닫은 새 할 일. 다음 [+]에서 되살린다(기록 시트와 같다) - 키보드를 내리려고
  // 뒤로 가기를 눌러도 친 글자를 잃지 않는다. 저장하면 남지 않는다
  const kept = useRef<TodoDraft | null>(null);
  const pathname = usePathname();
  const live = useRef({ loaded, assignee, toast });
  useEffect(() => {
    live.current = { loaded, assignee, toast };
  });

  const openNew = useCallback(() => {
    const { loaded: d, assignee: a, toast: say } = live.current;
    if (d === undefined) {
      waiting.current = true;
      return;
    }
    if (d === null) {
      say('할 일 시트를 불러오지 못했습니다');
      return;
    }
    const memo = kept.current;
    kept.current = null;
    setDraft(memo ?? blank(a));
  }, []);

  const openEdit = useCallback((t: TodoRow) => {
    setDraft({
      id: t.id,
      title: t.title,
      memo: t.memo ?? '',
      assignee: t.assignee,
      due: t.due_on,
      repeat: (t.repeat_rule as RepeatRule | null) ?? null,
      done: !!t.done_at,
    });
  }, []);

  useEffect(() => {
    if (!isPromise(data)) return;
    let alive = true;
    const take = (d: TodoContextData | null) => {
      if (!alive) return;
      setLoaded(d);
      live.current = { ...live.current, loaded: d };
      if (waiting.current && d) {
        const memo = kept.current;
        kept.current = null;
        setDraft(memo ?? blank(live.current.assignee));
      } else if (waiting.current) live.current.toast('할 일 시트를 불러오지 못했습니다');
      waiting.current = false;
    };
    data.then(take, () => take(null));
    return () => {
      alive = false;
    };
  }, [data]);

  const reportAssignee = useCallback((a: string | null | undefined) => setAssignee(a), []);
  useRegisterQuick(TODO_SHEET, openNew);

  const api = useMemo(
    () => ({ openNew, openEdit, reportAssignee }),
    [openNew, openEdit, reportAssignee],
  );

  return (
    <Ctx.Provider value={api}>
      {children}
      <TodoSheet
        draft={draft}
        setDraft={setDraft}
        onDismiss={() => {
          // 고치던 것을 닫으면 앞서 남겨둔 새 할 일은 그대로 둔다
          if (draft && draft.id === null) kept.current = draft.title.trim() ? draft : null;
          setDraft(null);
        }}
        members={loaded?.members ?? []}
        me={loaded?.me ?? null}
        open={loaded?.open}
        // 할 일 영역 밖(허브)에서 연 시트는 저장을 토스트로 알린다 - 반짝일 줄이 없다
        announce={pathname !== null && !pathname.startsWith(`/${TODO.slug}`)}
      />
    </Ctx.Provider>
  );
}
