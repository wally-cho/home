'use client';

import { useEffect, useRef, useState } from 'react';
import {
  addTodo,
  deleteTodo,
  recompleteTodo,
  reopenTodo,
  restoreTodo,
  updateTodo,
} from '@/lib/actions';
import { unwrap } from '@/lib/result';
import { Sheet } from '../ui/Sheet';
import { useToast } from '../ui/Toast';
import { personColor, personLabel, sharedColor, type Member } from './format';

export interface TodoDraft {
  id: number | null;
  title: string;
  memo: string;
  /** 카카오 회원번호. null = 같이 */
  assignee: string | null;
  /** 끝낸 일을 연 것이면 버튼 줄이 `다시 열기` */
  done: boolean;
}

/** 칩 하나. 고르면 잉크 바탕 흰 글자 */
function Pick({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      className={'todo-pick' + (on ? ' is-on' : '')}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/**
 * 할 일 추가·편집 시트. 제목만 치고 키보드의 완료를 누르면 저장 - 허브에서 2탭이다.
 * 키보드가 올라온 채로 칸이 다 보이게 담당 한 줄(44px)만 둔다.
 */
/** 열린 할 일 한 줄의 요약 - 같은 제목이 이미 있는지 알릴 때 쓴다 */
export interface OpenBrief {
  title: string;
}

export function TodoSheet({
  draft,
  setDraft,
  members,
  me,
  open = [],
  announce = false,
  onDismiss,
}: {
  draft: TodoDraft | null;
  setDraft: (d: TodoDraft | null) => void;
  members: Member[];
  me: string | null;
  /** 지금 열린 할 일. 같은 제목을 또 넣으려 하면 알린다(막지는 않는다) */
  open?: OpenBrief[];
  /**
   * 저장하면 토스트로 알린다. 할 일 영역 밖(허브)에서 열면 반짝일 줄이 없어 들어갔는지 알 수
   * 없다 - 그래서 같은 것을 또 넣는다. 영역 안에서는 줄이 반짝이니 조용히 닫는다
   */
  announce?: boolean;
  /** 저장하지 않고 닫을 때(뒤로 가기·바깥 탭·Esc). 없으면 그냥 닫는다 */
  onDismiss?: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  // busy는 다음 렌더에야 보인다. 한 프레임에 Enter 두 번이면 둘 다 false를 읽고 두 줄이 생긴다
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [memoOpen, setMemoOpen] = useState(!!draft?.memo);
  const titleId = 'todo-sheet-title';

  // 새로 열릴 때마다 시트 안의 상태를 비운다
  const [wasOpen, setWasOpen] = useState(!!draft);
  if (!!draft !== wasOpen) {
    setWasOpen(!!draft);
    if (draft) {
      setError(null);
      setBusy(false);
      setMemoOpen(!!draft.memo);
    }
  }

  // 바로 앞에 고친 값 위에 고친다. 렌더 사이에 탭이 여럿 들어와도 하나도 잃지 않는다
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  }, [draft]);

  const close = () => setDraft(null);
  if (!draft) return <Sheet open={false} onClose={close} />;

  const editing = draft.id !== null;
  const patch = (p: Partial<TodoDraft> | ((d: TodoDraft) => Partial<TodoDraft>)) => {
    const d = latest.current;
    if (!d) return;
    const next = { ...d, ...(typeof p === 'function' ? p(d) : p) };
    latest.current = next;
    setDraft(next);
  };

  const fields = () => ({
    title: draft.title.trim(),
    memo: draft.memo.trim() || null,
    assignee: draft.assignee,
  });

  const save = async () => {
    if (!draft.title.trim() || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const saved = { ...draft, title: draft.title.trim(), memo: draft.memo.trim() };
      if (editing) unwrap(await updateTodo({ id: draft.id as number, ...fields() }));
      else {
        const added = unwrap(await addTodo(fields()));
        if (announce) {
          close();
          toast(
            `할 일 추가 · ${saved.title}`,
            () => setDraft({ ...saved, id: added.id }),
            '고치기',
          );
          return;
        }
      }
      // 토스트 없이 닫는다 - 목록에서 그 줄이 연두로 반짝인다
      close();
    } catch (e) {
      setError((e as Error).message || '저장하지 못했습니다');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!editing || inFlight.current) return;
    inFlight.current = true;
    const id = draft.id as number;
    const title = draft.title;
    setBusy(true);
    try {
      unwrap(await deleteTodo(id));
      close();
      toast(`${title} 지움`, async () => {
        try {
          unwrap(await restoreTodo(id));
        } catch (e) {
          toast((e as Error).message || '되돌리지 못했습니다');
        }
      });
    } catch (e) {
      setError((e as Error).message || '지우지 못했습니다');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const reopen = async () => {
    if (!editing || inFlight.current) return;
    inFlight.current = true;
    const id = draft.id as number;
    setBusy(true);
    try {
      const res = unwrap(await reopenTodo(id));
      close();
      const { prevDoneAt: doneAt, prevDoneBy: doneBy } = res;
      // 되돌리기는 새로 끝내는 것이 아니라 원래 끝낸 시각·사람을 되살린다
      toast(
        '다시 열었습니다',
        doneAt && doneBy
          ? async () => {
              try {
                unwrap(await recompleteTodo(id, { doneAt, doneBy }));
              } catch (e) {
                toast((e as Error).message || '되돌리지 못했습니다');
              }
            }
          : undefined,
      );
    } catch (e) {
      setError((e as Error).message || '다시 열지 못했습니다');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const typed = draft.title.trim();
  const dup = !editing && typed ? open.find((o) => o.title.trim() === typed) : undefined;

  const people = [
    ...members.filter((m) => m.kakao_id === me),
    ...members.filter((m) => m.kakao_id !== me),
  ];

  const footer = (
    <>
      {error && (
        <p className="todo-error" role="alert">
          {error}
        </p>
      )}
      <div className="todo-foot">
        {editing && (
          <button
            type="button"
            className={'ui-btn is-secondary todo-side' + (draft.done ? '' : ' is-danger-text')}
            onClick={draft.done ? reopen : remove}
            disabled={busy}
          >
            {draft.done ? '다시 열기' : '삭제'}
          </button>
        )}
        <button
          type="button"
          className="ui-btn is-primary"
          onClick={save}
          disabled={!draft.title.trim() || busy}
        >
          {busy ? '저장 중' : '저장'}
        </button>
      </div>
    </>
  );

  return (
    <Sheet
      open
      onClose={onDismiss ?? close}
      labelledBy={titleId}
      footer={footer}
      className="todo-sheet"
    >
      <span id={titleId} className="sr-only">
        {editing ? '할 일 고치기' : '할 일 추가'}
      </span>
      <input
        className="todo-title"
        value={draft.title}
        maxLength={60}
        placeholder="할 일"
        aria-label="할 일"
        enterKeyHint="done"
        // 새 일은 바로 친다. 고칠 때는 대개 담당을 바꾸러 온다 - 키보드가 칸을 가린다
        data-autofocus={editing ? undefined : true}
        onChange={(e) => patch({ title: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void save();
          }
        }}
      />
      {dup && (
        <p className="todo-dup" role="status">
          이미 있음
        </p>
      )}

      <div className="todo-row" role="radiogroup" aria-label="담당">
        <span className="todo-k">담당</span>
        <div className="todo-picks">
          {people.map((m) => (
            <Pick
              key={m.kakao_id}
              on={draft.assignee === m.kakao_id}
              onClick={() => patch({ assignee: m.kakao_id })}
            >
              <i
                className="todo-dot"
                style={{ background: personColor(m.hue) }}
                aria-hidden="true"
              />
              {personLabel(m.kakao_id, me, members)}
            </Pick>
          ))}
          <Pick on={draft.assignee === null} onClick={() => patch({ assignee: null })}>
            <i
              className="todo-dot"
              style={{ background: sharedColor(members) }}
              aria-hidden="true"
            />
            같이
          </Pick>
        </div>
      </div>

      {memoOpen ? (
        <input
          className="todo-memo"
          value={draft.memo}
          maxLength={200}
          placeholder="메모"
          aria-label="메모"
          onChange={(e) => patch({ memo: e.target.value })}
        />
      ) : (
        <button type="button" className="todo-memo-add" onClick={() => setMemoOpen(true)}>
          + 메모
        </button>
      )}
    </Sheet>
  );
}
