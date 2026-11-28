'use client';

import { useId, useOptimistic, useState, useTransition } from 'react';
import { deleteMethod, moveCategory, moveMethod, saveCategory, saveMethod } from '@/lib/actions';
import { unwrap, type ActionResult } from '@/lib/result';
import type { CategoryRow } from '@/lib/types';
import { SettingsBar } from './shell/SettingsBar';
import { Button } from './ui/Button';
import { Card } from './ui/Card';
import { CategoryBadge } from './ui/CategoryBadge';
import { TextField } from './ui/Fields';
import { IconButton } from './ui/IconButton';
import { ListRow } from './ui/ListRow';
import { Section } from './ui/Section';
import { Sheet } from './ui/Sheet';
import { Switch } from './ui/Switch';
import { useToast, type ShowToast } from './ui/Toast';

export interface MethodItem {
  id: number;
  name: string;
  /** 이 수단으로 빠져나가는 계획 그룹. 쓰는 곳이 있으면 지울 수 없다 */
  groups: string[];
}

export interface SettingsData {
  categories: CategoryRow[];
  methods: MethodItem[];
}

/** 받침이 있으면 '을', 없으면 '를'. 한글이 아니면 '을' */
export function eul(word: string): string {
  const c = word.charCodeAt(word.length - 1) - 0xac00;
  if (c < 0 || c > 11171) return '을';
  return c % 28 ? '을' : '를';
}

type Move = { id: number; dir: -1 | 1 };

/** 되돌리기도 실패할 수 있다. 조용히 넘기면 되돌린 줄 알고 지나간다 */
async function undo(toast: ShowToast, run: () => Promise<ActionResult<unknown>>) {
  try {
    unwrap(await run());
  } catch (e) {
    toast((e as Error).message || '되돌리지 못했습니다');
  }
}

/** 옆 자리와 바꾼다. `skip`인 줄(기타)은 건너뛰지도, 움직이지도 않는다 */
function swap<T extends { id: number }>(list: T[], { id, dir }: Move, skip?: (t: T) => boolean) {
  const movable = list.filter((t) => !skip?.(t));
  const i = movable.findIndex((t) => t.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= movable.length) return list;
  const a = list.indexOf(movable[i]);
  const b = list.indexOf(movable[j]);
  const next = [...list];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}

const isFallback = (c: CategoryRow) => !!c.is_fallback;

/**
 * 가계부 설정 - 카테고리와 지급 수단의 이름과 순서. 바꿀 수 있는 것만 둔다.
 * 이번 달 카테고리별 금액은 여기 두지 않는다(기록 화면의 칩이 맡는다).
 * 하단 네비가 없다. `완료`로 나간다.
 */
export function SettingsScreen({ categories, methods }: SettingsData) {
  const toast = useToast();
  const [, startMove] = useTransition();
  const [cats, moveCat] = useOptimistic(categories, (l: CategoryRow[], m: Move) =>
    swap(l, m, isFallback),
  );
  const [meths, moveMeth] = useOptimistic(methods, (l: MethodItem[], m: Move) => swap(l, m));
  const [catSheet, setCatSheet] = useState<Opened<CategoryRow>>(CLOSED);
  const [methSheet, setMethSheet] = useState<Opened<MethodItem>>(CLOSED);

  const hidden = cats.filter((c) => c.hidden_at).length;
  const movable = cats.filter((c) => !c.is_fallback);

  // 누른 순간 자리를 바꿔 그린다. 서버가 다시 그린 목록이 오면 그것으로 갈아낀다
  const move = (kind: 'cat' | 'meth', m: Move) =>
    startMove(async () => {
      if (kind === 'cat') moveCat(m);
      else moveMeth(m);
      try {
        unwrap(await (kind === 'cat' ? moveCategory(m.id, m.dir) : moveMethod(m.id, m.dir)));
      } catch (e) {
        toast((e as Error).message || '옮기지 못했습니다');
      }
    });

  return (
    <>
      <SettingsBar title="가계부 설정" />
      <main className="ui-screen set">
        <Section title="카테고리" aside={`${cats.length}개${hidden ? ` · ${hidden}개 숨김` : ''}`}>
          <Card flush>
            {cats.map((c) => {
              const at = movable.indexOf(c);
              return (
                <div key={c.id} className={'set-row' + (c.hidden_at ? ' is-off' : '')}>
                  <ListRow
                    className="set-row-main"
                    onClick={() => setCatSheet(open(c))}
                    leading={<CategoryBadge hue={c.hue} name={c.name} size={36} />}
                    title={c.name}
                    sub={c.hidden_at ? '숨김' : c.is_fallback ? '숨길 수 없음' : undefined}
                  />
                  {!c.is_fallback && (
                    <Order
                      name={c.name}
                      first={at === 0}
                      last={at === movable.length - 1}
                      onMove={(dir) => move('cat', { id: c.id, dir })}
                    />
                  )}
                </div>
              );
            })}
          </Card>
          <Button
            variant="secondary"
            block
            className="set-add"
            onClick={() => setCatSheet(open<CategoryRow>(null))}
          >
            + 카테고리 추가
          </Button>
        </Section>

        <Section title="지급 수단" aside={`${meths.length}개`}>
          <Card flush>
            {meths.length === 0 && <p className="ui-empty-line">지급 수단이 없습니다</p>}
            {meths.map((m, i) => (
              <div key={m.id} className="set-row">
                <ListRow
                  className="set-row-main"
                  onClick={() => setMethSheet(open(m))}
                  title={m.name}
                  sub={m.groups.length ? m.groups.join(' · ') : undefined}
                />
                <Order
                  name={m.name}
                  first={i === 0}
                  last={i === meths.length - 1}
                  onMove={(dir) => move('meth', { id: m.id, dir })}
                />
              </div>
            ))}
          </Card>
          <Button
            variant="secondary"
            block
            className="set-add"
            onClick={() => setMethSheet(open<MethodItem>(null))}
          >
            + 지급 수단 추가
          </Button>
        </Section>
      </main>

      <CategorySheet
        key={`c${catSheet.seq}`}
        state={catSheet}
        onClose={() => setCatSheet((s) => ({ ...s, open: false }))}
      />
      <MethodSheet
        key={`m${methSheet.seq}`}
        state={methSheet}
        onClose={() => setMethSheet((s) => ({ ...s, open: false }))}
      />
    </>
  );
}

/**
 * 시트의 대상. 닫혀도 대상을 들고 있어야 닫히는 동안 내용이 남는다.
 * `seq`는 열 때마다 늘어서 폼을 새로 시작하게 한다(key).
 */
type Opened<T> = { open: boolean; target: T | null; seq: number };
const CLOSED = { open: false, target: null, seq: 0 };
let seqN = 0;
function open<T>(target: T | null): Opened<T> {
  seqN += 1;
  return { open: true, target, seq: seqN };
}

const UP = <path d="M6 15l6-6 6 6" />;
const DOWN = <path d="M6 9l6 6 6-6" />;

/** 순서 버튼 둘. 44x44, 이름이 무엇을 옮기는지 말한다(`식비 위로`) */
function Order({
  name,
  first,
  last,
  onMove,
}: {
  name: string;
  first: boolean;
  last: boolean;
  onMove: (dir: -1 | 1) => void;
}) {
  return (
    <span className="set-ord">
      <IconButton label={`${name} 위로`} icon={UP} disabled={first} onClick={() => onMove(-1)} />
      <IconButton label={`${name} 아래로`} icon={DOWN} disabled={last} onClick={() => onMove(1)} />
    </span>
  );
}

function SheetFooter({
  formId,
  err,
  busy,
  onClose,
}: {
  formId: string;
  err: string | null;
  busy: boolean;
  onClose: () => void;
}) {
  return (
    <>
      {err && (
        <p className="set-err" role="alert">
          {err}
        </p>
      )}
      <div className="set-btns">
        <Button variant="secondary" onClick={onClose}>
          취소
        </Button>
        <Button type="submit" form={formId} busy={busy} busyLabel="저장 중">
          저장
        </Button>
      </div>
    </>
  );
}

function CategorySheet({ state, onClose }: { state: Opened<CategoryRow>; onClose: () => void }) {
  const toast = useToast();
  const formId = useId();
  const c = state.target;
  const [name, setName] = useState(c?.name ?? '');
  const [hidden, setHidden] = useState(!!c?.hidden_at);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      unwrap(await saveCategory({ id: c?.id ?? null, name, hidden }));
      onClose();
      const n = name.trim();
      // 숨기기는 되돌릴 수 있다. 확인을 묻지 않고 숨긴 뒤 5초간 되돌리기를 띄운다
      if (c && hidden && !c.hidden_at) {
        toast(`${n}${eul(n)} 숨겼습니다`, () =>
          undo(toast, () => saveCategory({ id: c.id, name: n, hidden: false })),
        );
      } else {
        toast(c ? '저장했습니다' : `${n}${eul(n)} 추가했습니다`);
      }
    } catch (e2) {
      setErr((e2 as Error).message || '저장하지 못했습니다');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={state.open}
      onClose={onClose}
      title={c ? c.name : '카테고리 추가'}
      footer={<SheetFooter formId={formId} err={err} busy={busy} onClose={onClose} />}
    >
      <form id={formId} className="set-form" onSubmit={submit}>
        <TextField
          label="이름"
          value={name}
          maxLength={10}
          placeholder="예: 반려동물"
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
        />
        {c && !c.is_fallback && (
          <Switch label="입력 화면에서 숨기기" checked={hidden} onChange={setHidden} />
        )}
      </form>
    </Sheet>
  );
}

function MethodSheet({ state, onClose }: { state: Opened<MethodItem>; onClose: () => void }) {
  const toast = useToast();
  const formId = useId();
  const m = state.target;
  const [name, setName] = useState(m?.name ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inUse = (m?.groups.length ?? 0) > 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      unwrap(await saveMethod({ id: m?.id ?? null, name }));
      onClose();
      toast('저장했습니다');
    } catch (e2) {
      setErr((e2 as Error).message || '저장하지 못했습니다');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!m || busy) return;
    setBusy(true);
    setErr(null);
    try {
      unwrap(await deleteMethod(m.id));
      onClose();
      // 쓰는 곳이 없는 수단만 지워지므로 이름으로 다시 만들면 같다(자리는 맨 뒤)
      toast(`${m.name}${eul(m.name)} 지웠습니다`, () =>
        undo(toast, () => saveMethod({ id: null, name: m.name })),
      );
    } catch (e2) {
      // 기록이 쓰고 있으면 여기로 온다. 서버가 준 문구를 그대로 둔다
      setErr((e2 as Error).message || '지우지 못했습니다');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={state.open}
      onClose={onClose}
      title={m ? m.name : '지급 수단 추가'}
      headAside={
        m && !inUse ? (
          <button type="button" className="set-del" onClick={() => void remove()} disabled={busy}>
            삭제
          </button>
        ) : undefined
      }
      footer={<SheetFooter formId={formId} err={err} busy={busy} onClose={onClose} />}
    >
      <form id={formId} className="set-form" onSubmit={submit}>
        <TextField
          label="이름"
          value={name}
          maxLength={12}
          placeholder="예: 신한 신용"
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
        />
        {m && inUse && <p className="set-use">{m.groups.join(' · ')}에서 쓰는 중</p>}
      </form>
    </Sheet>
  );
}
