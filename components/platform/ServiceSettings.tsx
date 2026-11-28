'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { areaBySlug, type Area } from '@/lib/areas';
import { saveAreaPref, signOut } from '@/lib/actions';
import { unwrap } from '@/lib/result';
import { useToast } from '../ui/Toast';
import { Section } from '../ui/Section';
import { Card } from '../ui/Card';
import { Switch } from '../ui/Switch';
import { IconButton } from '../ui/IconButton';
import { AreaTile } from '../shell/AreaTile';
import { SettingsBar } from '../shell/SettingsBar';

const UP = <path d="M6 15l6-6 6 6" />;
const DOWN = <path d="M6 9l6 6 6-6" />;

/**
 * 서비스 설정 `/settings` - 영역의 순서·보이기, 계정, 개인정보처리방침과 버전.
 * 영역의 것(카테고리, 캘린더 연결)은 각 영역 설정에 둔다. 사람별 설정은 만들지 않는다 -
 * 둘이 같은 순서·같은 영역을 본다.
 *
 * 순서와 보이기는 누르는 즉시 저장한다. 실패하면 되돌리고 토스트로 말한다.
 */
export function ServiceSettings({
  areas: initial,
  userName,
  version,
}: {
  /** 서비스 설정 순서. 숨긴 영역도 들어 있다 */
  areas: { slug: string; hidden: boolean }[];
  userName: string | null;
  version: string | null;
}) {
  const toast = useToast();
  const [rows, setRows] = useState(initial);
  const [pending, start] = useTransition();
  const visible = rows.filter((r) => !r.hidden).length;

  const commit = (next: typeof rows) => {
    const prev = rows;
    setRows(next);
    start(async () => {
      try {
        unwrap(
          await saveAreaPref(
            next.map((r) => r.slug),
            next.filter((r) => r.hidden).map((r) => r.slug),
          ),
        );
      } catch (e) {
        setRows(prev);
        toast((e as Error).message || '저장하지 못했습니다');
      }
    });
  };

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    commit(next);
  };

  return (
    <>
      <SettingsBar title="서비스 설정" />
      <main className="ui-screen settings-svc" aria-busy={pending || undefined}>
        <Section title="영역" aside={`${visible}개 보임`}>
          <Card flush>
            {rows.map((r, i) => {
              const area = areaBySlug(r.slug) as Area;
              const last = !r.hidden && visible === 1;
              return (
                <div key={r.slug} className={'svc-row' + (r.hidden ? ' is-off' : '')}>
                  <AreaTile area={area} size={36} />
                  <Switch
                    className="svc-switch"
                    label={area.name}
                    checked={!r.hidden}
                    // 영역을 하나는 남긴다 - 다 숨기면 허브가 빈다
                    disabled={last}
                    onChange={(on) =>
                      commit(rows.map((x) => (x.slug === r.slug ? { ...x, hidden: !on } : x)))
                    }
                  />
                  <span className="svc-ord">
                    <IconButton
                      label={`${area.name} 위로`}
                      icon={UP}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    />
                    <IconButton
                      label={`${area.name} 아래로`}
                      icon={DOWN}
                      disabled={i === rows.length - 1}
                      onClick={() => move(i, 1)}
                    />
                  </span>
                </div>
              );
            })}
          </Card>
        </Section>

        <Section title="계정">
          <Card flush>
            <div className="svc-row">
              <span className="svc-account">카카오{userName ? ` · ${userName}` : ''}</span>
              <form action={signOut}>
                <button type="submit" className="ui-btn is-text">
                  로그아웃
                </button>
              </form>
            </div>
          </Card>
        </Section>

        <p className="svc-foot">
          <Link href="/privacy">개인정보처리방침</Link>
          {version && <span className="num"> · {version}</span>}
        </p>
      </main>
    </>
  );
}
