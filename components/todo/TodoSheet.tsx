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
import { today as todayKst } from '@/lib/month';
import { Sheet } from '../ui/Sheet';
import { useToast } from '../ui/Toast';
import {
  addDays,
  personColor,
  personLabel,
  repeatLabel,
  rulesFor,
  sharedColor,
  shortDate,
  weekendOf,
  type Member,
  type RepeatRule,
} from './format';

export interface TodoDraft {
  id: number | null;
  title: string;
  memo: string;
  /** 카카오 회원번호. null = 같이 */
  assignee: string | null;
  due: string | null;
  repeat: RepeatRule | null;
  /** 끝낸 일을 연 것이면 버튼 줄이 `다시 열기` */
  done: boolean;
}

/** 칩 하나. 고르면 잉크 바탕 흰 글자 */
function Pick({
  on,
  onClick,
  children,
  label,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={label}
      className={'todo-pick' + (on ? ' is-on' : '')}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/**
 * 할 일 추가·편집 시트. 제목만 치고 키보드의 완료를 누르면 저장 - 허브에서 2탭이다.
 * 키보드가 올라온 채로 칸이 다 보이게 한 줄씩 낮게 둔다(담당·기한·반복 각 44px).
 *
 * 반복의 요일·날짜는 기한에서 가져온다. 기한 없이 반복을 고르면 기한을 오늘로 채운다 -
 * 반복에는 기준일이 필요하다.
 */
/** 열린 할 일 한 줄의 요약 - 같은 제목이 이미 있는지 알릴 때 쓴다 */
export interface OpenBrief {
  title: string;
  due_on: string | null;
  repeat_rule: string | null;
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
  const dateInput = useRef<HTMLInputElement>(null);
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

  const t = todayKst().ymd;
  const editing = draft.id !== null;
  const patch = (p: Partial<TodoDraft> | ((d: TodoDraft) => Partial<TodoDraft>)) => {
    const d = latest.current;
    if (!d) return;
    const next = { ...d, ...(typeof p === 'function' ? p(d) : p) };
    latest.current = next;
    setDraft(next);
  };

  // 기한 칩: 오늘·내일·주말과 같은 날이면 그 칩(앞의 칩이 이긴다), 아니면 `날짜`
  const fixed = [
    { key: 'today', label: '오늘', ymd: t },
    { key: 'tomorrow', label: '내일', ymd: addDays(t, 1) },
    { key: 'weekend', label: '주말', ymd: weekendOf(t) },
  ];
  const dueKey = !draft.due ? 'none' : (fixed.find((f) => f.ymd === draft.due)?.key ?? 'date');

  const setDue = (due: string | null) =>
    patch((d) => {
      if (!due) return { due: null, repeat: null };
      // 반복이 있으면 바뀐 기한의 요일·날짜를 따라간다
      if (!d.repeat || d.repeat === 'daily') return { due };
      const r = rulesFor(due);
      return { due, repeat: d.repeat.startsWith('weekly') ? r.weekly : r.monthly };
    });

  const base = draft.due ?? t;
  const rules = rulesFor(base);
  // 규칙은 누르는 순간의 기한에서 만든다(같은 렌더에 기한을 먼저 바꿨어도 따라간다)
  const setRepeat = (kind: 'daily' | 'weekly' | 'monthly' | null) =>
    patch((d) => {
      if (!kind) return { repeat: null };
      const due = d.due ?? t;
      const r = rulesFor(due);
      return { due, repeat: kind === 'daily' ? 'daily' : kind === 'weekly' ? r.weekly : r.monthly };
    });

  const fields = () => ({
    title: draft.title.trim(),
    memo: draft.memo.trim() || null,
    assignee: draft.assignee,
    dueOn: draft.due,
    repeatRule: draft.repeat,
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
        res.repeatMoved ? '다시 열었습니다 · 반복은 다음 회차에 있습니다' : '다시 열었습니다',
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
  const dupRepeat = dup ? repeatLabel(dup.repeat_rule) : null;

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
        // 새 일은 바로 친다. 고칠 때는 대개 기한·담당을 바꾸러 온다 - 키보드가 칸을 가린다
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
          <span className="todo-bit">이미 있음</span>
          {dup.due_on && <span className="todo-bit">{shortDate(dup.due_on)}</span>}
          {dupRepeat && <span className="todo-bit">↻ {dupRepeat}</span>}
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

      <div className="todo-row" role="radiogroup" aria-label="기한">
        <span className="todo-k">기한</span>
        <div className="todo-picks">
          <Pick on={dueKey === 'none'} onClick={() => setDue(null)}>
            없음
          </Pick>
          {fixed.map((f) => (
            <Pick key={f.key} on={dueKey === f.key} onClick={() => setDue(f.ymd)}>
              {f.label}
            </Pick>
          ))}
          <Pick
            on={dueKey === 'date'}
            label={dueKey === 'date' ? `날짜 ${shortDate(draft.due!)}` : '날짜 고르기'}
            onClick={() => {
              const el = dateInput.current;
              if (!el) return;
              if (typeof el.showPicker === 'function') {
                try {
                  el.showPicker();
                  return;
                } catch {
                  /* 사용자 동작 밖이면 막힌다 - 아래로 */
                }
              }
              el.click();
            }}
          >
            {dueKey === 'date' ? shortDate(draft.due!) : '날짜'}
          </Pick>
          <input
            ref={dateInput}
            type="date"
            className="todo-date"
            tabIndex={-1}
            aria-hidden="true"
            value={draft.due ?? ''}
            onChange={(e) => setDue(e.target.value || null)}
          />
        </div>
      </div>

      <div className="todo-row" role="radiogroup" aria-label="반복">
        <span className="todo-k">반복</span>
        <div className="todo-picks">
          <Pick on={!draft.repeat} onClick={() => setRepeat(null)}>
            없음
          </Pick>
          <Pick on={draft.repeat === 'daily'} onClick={() => setRepeat('daily')}>
            매일
          </Pick>
          <Pick on={!!draft.repeat?.startsWith('weekly')} onClick={() => setRepeat('weekly')}>
            {repeatLabel(rules.weekly)}
          </Pick>
          <Pick on={!!draft.repeat?.startsWith('monthly')} onClick={() => setRepeat('monthly')}>
            {repeatLabel(rules.monthly)}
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
