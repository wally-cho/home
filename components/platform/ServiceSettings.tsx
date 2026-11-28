'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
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
import { MembersSection } from './MembersSection';
import { NotifySection } from './NotifySection';
import type { NotifyState } from '@/lib/notify/state';
import type { Member } from '../todo/format';

type Row = { slug: string; hidden: boolean };

const UP = <path d="M6 15l6-6 6 6" />;
const DOWN = <path d="M6 9l6 6 6-6" />;

/**
 * 서비스 설정 `/settings` - 구성원, 알림, 영역의 순서·보이기, 계정, 개인정보처리방침과 버전.
 * 영역의 것(카테고리, 캘린더 연결)은 각 영역 설정에 둔다. 영역 순서·보이기는 둘이 같다 -
 * 사람별인 것은 알림 설정·푸시를 받는 기기, 그리고 읽을거리의 구독·보관뿐이다. 출근 시각과
 * 관심사는 사람마다 다르다.
 *
 * 순서와 보이기는 누르는 즉시 저장한다. 실패하면 서버가 받아 준 마지막 상태로 되돌리고 토스트로 말한다.
 */
export function ServiceSettings({
  areas: initial,
  userName,
  version,
  members = [],
  me = null,
  notify,
}: {
  /** 보는 사람의 알림 설정. null이면 읽지 못한 것(섹션은 한 줄), 주지 않으면 섹션을 그리지 않는다 */
  notify?: NotifyState | null;
  /** 구성원(이름·사람색). 서비스 설정의 맨 위 */
  members?: Member[];
  me?: string | null;
  /** 서비스 설정 순서. 숨긴 영역도 들어 있다 */
  areas: { slug: string; hidden: boolean }[];
  userName: string | null;
  version: string | null;
}) {
  const toast = useToast();
  const [rows, setRows] = useState(initial);
  const [saving, setSaving] = useState(0);
  // 화면에 보이는 마지막 상태(빠른 연속 탭도 앞 탭 위에 쌓인다)와 서버가 마지막으로 받아 준 상태
  const current = useRef(initial);
  const confirmed = useRef(initial);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const seq = useRef(0);
  const visible = rows.filter((r) => !r.hidden).length;

  /**
   * 바꾸고 저장한다. 저장은 한 번에 하나씩, 순서대로 - 먼저 보낸 것이 나중에 도착해 새 순서를
   * 덮지 않게. 저장할 것은 언제나 전체 상태라 줄 서 있는 동안 더 새 것이 오면 앞 것은 건너뛴다.
   * 실패하면 서버가 마지막으로 받아 준 상태로 되돌린다(직전 탭의 상태가 아니라).
   */
  const commit = (change: (r: Row[]) => Row[] | null) => {
    const next = change(current.current);
    if (!next) return;
    current.current = next;
    setRows(next);
    const my = ++seq.current;
    setSaving((n) => n + 1);
    queue.current = queue.current.then(async () => {
      try {
        if (my !== seq.current) return;
        unwrap(
          await saveAreaPref(
            next.map((r) => r.slug),
            next.filter((r) => r.hidden).map((r) => r.slug),
          ),
        );
        confirmed.current = next;
      } catch (e) {
        if (my === seq.current) {
          current.current = confirmed.current;
          setRows(confirmed.current);
          toast((e as Error).message || '저장하지 못했습니다');
        }
      } finally {
        setSaving((n) => n - 1);
      }
    });
  };

  const move = (slug: string, dir: -1 | 1) =>
    commit((r) => {
      const i = r.findIndex((x) => x.slug === slug);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= r.length) return null;
      const next = [...r];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const setHidden = (slug: string, hidden: boolean) =>
    commit((r) => {
      const next = r.map((x) => (x.slug === slug ? { ...x, hidden } : x));
      // 영역을 하나는 남긴다 - 다 숨기면 허브가 빈다
      return next.some((x) => !x.hidden) ? next : null;
    });

  return (
    <>
      <SettingsBar title="서비스 설정" />
      <main className="ui-screen settings-svc" aria-busy={saving > 0 || undefined}>
        <MembersSection members={members} me={me} />

        {notify !== undefined && <NotifySection notify={notify} />}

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
                    onChange={(on) => setHidden(r.slug, !on)}
                  />
                  <span className="svc-ord">
                    <IconButton
                      label={`${area.name} 위로`}
                      icon={UP}
                      disabled={i === 0}
                      onClick={() => move(r.slug, -1)}
                    />
                    <IconButton
                      label={`${area.name} 아래로`}
                      icon={DOWN}
                      disabled={i === rows.length - 1}
                      onClick={() => move(r.slug, 1)}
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
