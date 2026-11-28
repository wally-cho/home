'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { connectNaver, disconnectCalendar, renameCalendar } from '@/lib/actions';
import { unwrap } from '@/lib/result';
import type { SourceRow } from '@/lib/calendar';
import { SettingsBar } from './shell/SettingsBar';
import { Button } from './ui/Button';
import { Card } from './ui/Card';
import { TextField } from './ui/Fields';
import { InlineConfirmButton } from './ui/InlineConfirmButton';
import { Section } from './ui/Section';
import { useToast, type ShowToast } from './ui/Toast';

/** 구글 동의 화면에서 돌아올 때 붙어 오는 결과(`/api/calendar/google/callback`) */
export type GoogleResult = 'ok' | 'denied' | 'fail';

const GOOGLE_MSG: Record<GoogleResult, string> = {
  ok: '구글 캘린더를 연결했습니다',
  denied: '구글에서 허용하지 않았습니다',
  fail: '구글에 연결하지 못했습니다',
};

export interface ScheduleSettingsData {
  sources: SourceRow[];
  google?: GoogleResult | null;
}

/**
 * 일정 영역의 설정 - 캘린더 연결·이름·해제. 가계부 설정과 한 화면에 섞지 않는다.
 *
 * 설정에는 바꿀 수 있는 것만 둔다. 마지막 동기화 시각은 읽기만 하는 값이라 일정 화면에 있다.
 * 끊긴 연결은 여기서도 `끊김`으로 보이고 그 자리에서 다시 붙인다 - 일정 화면의
 * `다시 연결`이 이리로 온다.
 */
export function ScheduleSettingsScreen({ sources, google }: ScheduleSettingsData) {
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  /** 펼친 네이버 폼. 끊긴 네이버를 다시 붙일 때는 그 줄의 값을 채워 연다 */
  const [naver, setNaver] = useState<{ id: string; owner: string } | null>(null);

  // 구글에서 돌아온 결과를 한 번 알리고 주소에서 지운다 - 새로고침에 또 뜨지 않게
  const told = useRef(false);
  useEffect(() => {
    if (!google || told.current) return;
    told.current = true;
    toast(GOOGLE_MSG[google]);
    router.replace(pathname);
  }, [google, toast, router, pathname]);

  return (
    <>
      <SettingsBar title="일정 설정" />
      <main className="ui-screen set">
        {/* 연결은 한 상자에 모은다. 무엇으로 붙었는지는 각 줄이 말한다 */}
        <Section title="캘린더 연결" aside="읽기만 합니다">
          <Card flush>
            {sources.length === 0 ? (
              <p className="ui-empty-line">연결한 캘린더가 없습니다</p>
            ) : (
              sources.map((s) => (
                <SourceLine
                  key={s.id}
                  s={s}
                  toast={toast}
                  onReconnectNaver={() => setNaver({ id: s.account ?? '', owner: s.owner })}
                />
              ))
            )}
          </Card>
        </Section>

        {naver ? (
          <NaverForm
            key={`${naver.id}:${naver.owner}`}
            initial={naver}
            toast={toast}
            onDone={() => setNaver(null)}
          />
        ) : (
          <div className="set-connect">
            {/* 구글은 서버 액션이 아니라 링크다. 동의 화면으로 나갔다 돌아온다 */}
            <a className="ui-btn is-secondary" href="/api/calendar/google/start">
              구글 연결
            </a>
            <Button variant="secondary" onClick={() => setNaver({ id: '', owner: '' })}>
              네이버 연결
            </Button>
          </div>
        )}
      </main>
    </>
  );
}

const PROVIDER = { google: '구글', naver: '네이버' } as const;

/**
 * 한 줄. 이름은 그 자리에서 고친다 - 시트를 열 만한 값이 아니다.
 * 계정 주소는 읽기만 하는 값이지만 둔다. 어느 계정에 붙었는지 모르면 잘못 연결했을 때
 * 알아챌 방법이 없다.
 */
function SourceLine({
  s,
  toast,
  onReconnectNaver,
}: {
  s: SourceRow;
  toast: ShowToast;
  onReconnectNaver: () => void;
}) {
  const [name, setName] = useState(s.owner);
  const [seen, setSeen] = useState(s.owner);
  // 상대가 바꾼 이름이 새로 오면 칸도 따라간다
  if (seen !== s.owner) {
    setSeen(s.owner);
    setName(s.owner);
  }
  const off = s.status === 'disconnected';

  const save = async () => {
    const next = name.trim();
    if (!next || next === s.owner) {
      setName(s.owner);
      return;
    }
    try {
      unwrap(await renameCalendar(s.id, next));
      toast('이름을 바꿨습니다');
    } catch (e) {
      setName(s.owner);
      toast((e as Error).message || '바꾸지 못했습니다');
    }
  };

  const disconnect = async () => {
    try {
      unwrap(await disconnectCalendar(s.id));
      toast(`${s.owner} 연결을 해제했습니다`);
    } catch (e) {
      toast((e as Error).message || '해제하지 못했습니다');
    }
  };

  return (
    <div className={'set-src' + (off ? ' is-off' : '')}>
      <i className="set-src-dot" style={{ background: s.color }} aria-hidden="true" />
      <span className="set-src-main">
        <span className="set-src-name">
          <input
            value={name}
            maxLength={12}
            aria-label={`${s.owner} 이름`}
            autoComplete="off"
            enterKeyHint="done"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            onBlur={() => void save()}
          />
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />
          </svg>
        </span>
        {/* 끊김을 앞에 둔다. 긴 계정 주소 뒤에 두면 말줄임에 잘린다 */}
        <span className="set-src-sub">
          {off && <b>끊김 · </b>}
          {PROVIDER[s.provider]}
          {s.account ? ` · ${s.account}` : ''}
        </span>
      </span>
      {off &&
        (s.provider === 'google' ? (
          <a className="set-src-again" href="/api/calendar/google/start">
            다시 연결
          </a>
        ) : (
          <button type="button" className="set-src-again" onClick={onReconnectNaver}>
            다시 연결
          </button>
        ))}
      {/* 해제는 자격을 지워 되돌릴 수 없다. 같은 자리에서 한 번 더 받는다 */}
      <InlineConfirmButton
        label="해제"
        confirmLabel="정말 해제"
        onConfirm={() => void disconnect()}
      />
    </div>
  );
}

/**
 * 네이버는 OAuth가 없다. CalDAV라 아이디와 **애플리케이션 비밀번호**를 받는다.
 * 계정 비밀번호를 받으면 우리 DB에 든 값이 메일·페이까지 여는 열쇠가 된다.
 * 저장하기 전에 서버가 한 번 붙어본다(`connectNaver`). 틀리면 그 문구를 버튼 위에 둔다.
 */
function NaverForm({
  initial,
  toast,
  onDone,
}: {
  initial: { id: string; owner: string };
  toast: ShowToast;
  onDone: () => void;
}) {
  const [id, setId] = useState(initial.id);
  const [pw, setPw] = useState('');
  const [owner, setOwner] = useState(initial.owner);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !id.trim() || !pw.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      unwrap(await connectNaver(id, pw, owner));
      // 비밀번호를 화면에 남겨두지 않는다
      setPw('');
      onDone();
      toast('네이버 캘린더를 연결했습니다');
    } catch (e2) {
      setErr((e2 as Error).message || '연결하지 못했습니다');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <form className="set-naver" onSubmit={submit} aria-label="네이버 연결">
        <p className="set-naver-path">
          네이버 &gt; 보안설정 &gt; 2단계 인증 &gt; 애플리케이션 비밀번호
        </p>
        <TextField
          label="네이버 아이디"
          value={id}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="@naver.com 빼고"
          onChange={(e) => setId(e.target.value)}
        />
        <TextField
          label="애플리케이션 비밀번호"
          type="password"
          value={pw}
          autoComplete="off"
          onChange={(e) => setPw(e.target.value)}
        />
        <TextField
          label="화면에 뜰 이름"
          value={owner}
          maxLength={12}
          autoComplete="off"
          onChange={(e) => setOwner(e.target.value)}
        />
        {/* 실패는 그대로 보여준다. 무엇이 틀렸는지 말해주지 않으면 다시 넣을 수 없다 */}
        {err && (
          <p className="set-err" role="alert">
            {err}
          </p>
        )}
        <div className="set-btns">
          <Button variant="secondary" onClick={onDone}>
            취소
          </Button>
          <Button
            type="submit"
            busy={busy}
            busyLabel="붙어보는 중"
            disabled={!id.trim() || !pw.trim()}
          >
            연결
          </Button>
        </div>
      </form>
    </Card>
  );
}
