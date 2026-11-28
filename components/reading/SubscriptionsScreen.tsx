'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { BUNDLES, CATEGORIES, bundleSlugs, type BundleKey } from '@/lib/reading/catalog';
import { saveSubscriptions } from '@/lib/actions';
import type { SubscriptionRow } from '@/lib/reading/read';
import { unwrap } from '@/lib/result';
import { Card } from '../ui/Card';
import { Section } from '../ui/Section';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';
import { Chevron } from '../ui/icons';
import { SettingsBar } from '../shell/SettingsBar';
import { hostOf, overDailyCap } from './format';


const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((s) => b.includes(s));

/**
 * 읽을거리 설정 `/reading/settings` - 구독 고르기. 분류별(백엔드 · 디자인 · IT 뉴스 · AI) 피드 줄마다 토글.
 *
 * 선택 하나하나가 즉시 저장이고 서비스 설정의 줄 세우기를 그대로 쓴다 - 빠르게 연달아 눌러도 앞 탭
 * 위에 쌓고, 저장은 한 번에 하나씩 가장 새 상태만, 실패하면 서버가 마지막으로 받아 준 상태로 되돌린다.
 */
export function SubscriptionsScreen({
  rows,
  notify,
}: {
  rows: SubscriptionRow[];
  /** 알림 줄 오른쪽 글자(`매일 08:00` / `꺼짐`). 모르면 null - 화살표만 둔다 */
  notify: string | null;
}) {
  const toast = useToast();
  const initial = rows.filter((r) => r.subscribed).map((r) => r.slug);
  const [subs, setSubs] = useState<string[]>(initial);
  const [saving, setSaving] = useState(0);
  const current = useRef(initial);
  const confirmed = useRef(initial);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const seq = useRef(0);
  const on = new Set(subs);

  /** 바꾸고 저장한다. 바뀐 것이 없으면 false - 아무것도 보내지 않는다 */
  const commit = (change: (s: string[]) => string[]): boolean => {
    const next = change(current.current);
    if (sameSet(next, current.current)) return false;
    current.current = next;
    setSubs(next);
    const my = ++seq.current;
    setSaving((n) => n + 1);
    queue.current = queue.current.then(async () => {
      try {
        // 줄 서 있는 동안 더 새 상태가 왔으면 건너뛴다 - 저장할 것은 언제나 전체 상태다
        if (my !== seq.current) return;
        const { subscribed } = unwrap(await saveSubscriptions(next));
        confirmed.current = subscribed;
      } catch (e) {
        if (my === seq.current) {
          current.current = confirmed.current;
          setSubs(confirmed.current);
          toast((e as Error).message || '저장하지 못했습니다');
        }
      } finally {
        setSaving((n) => n - 1);
      }
    });
    return true;
  };

  const turn = (slugs: string[], value: boolean) =>
    commit((s) => (value ? [...new Set([...s, ...slugs])] : s.filter((x) => !slugs.includes(x))));

  /** 추천 묶음은 더하기만 한다 - `둘 다`가 두 묶음의 합이라 한쪽을 끄면 다른 쪽이 깨진다 */
  const addBundle = (key: BundleKey, label: string) => {
    const known = new Set(rows.map((r) => r.slug));
    const added = bundleSlugs(key).filter((s) => known.has(s) && !current.current.includes(s));
    if (!added.length) {
      toast('이미 모두 구독 중입니다');
      return;
    }
    turn(added, true);
    toast(`${label} ${added.length}곳을 더했습니다`, () => turn(added, false));
  };

  const setCategory = (label: string, slugs: string[], value: boolean) => {
    const changed = slugs.filter((s) => current.current.includes(s) !== value);
    if (!turn(changed, value)) return;
    toast(`${label} ${changed.length}곳을 ${value ? '켰습니다' : '껐습니다'}`, () =>
      turn(changed, !value),
    );
  };

  return (
    <>
      <SettingsBar title="읽을거리 설정" />
      <main className="ui-screen reading-settings" aria-busy={saving > 0 || undefined}>
        <Section title="추천 묶음">
          <div className="reading-bundles is-row">
            {BUNDLES.map((b) => (
              <button
                key={b.key}
                type="button"
                className="ui-chipbtn"
                onClick={() => addBundle(b.key, b.label)}
              >
                {b.label}
              </button>
            ))}
          </div>
        </Section>

        <Card flush>
          <Link className="reading-notify" href="/settings#notify">
            <span>알림</span>
            {notify && <span className="reading-notify-state num">{notify}</span>}
            <Chevron dir="right" />
          </Link>
        </Card>

        {CATEGORIES.map((c) => {
          const list = rows.filter((r) => r.category === c.key);
          if (!list.length) return null;
          const slugs = list.map((r) => r.slug);
          const any = slugs.some((s) => on.has(s));
          return (
            <Section
              key={c.key}
              title={c.label}
              action={
                <button
                  type="button"
                  className="ui-btn is-text reading-all"
                  onClick={() => setCategory(c.label, slugs, !any)}
                >
                  {any ? '모두 끄기' : '모두 켜기'}
                </button>
              }
            >
              <Card flush>
                {list.map((r) => (
                  <div className="reading-feed" key={r.slug}>
                    <Switch
                      checked={on.has(r.slug)}
                      onChange={(v) => turn([r.slug], v)}
                      label={
                        <>
                          <span className="reading-feed-name">
                            <span className="reading-feed-title">{r.name}</span>
                            {r.foreign && <span className="reading-feed-tag">해외</span>}
                          </span>
                          <span className={'reading-feed-sub' + (r.failing ? ' neg' : '')}>
                            {r.failing
                              ? '가져오지 못함'
                              : r.rate
                                ? `${r.rate}${overDailyCap(r.rate) ? ' · 3건만 보임' : ''}`
                                : hostOf(r.site)}
                          </span>
                        </>
                      }
                    />
                  </div>
                ))}
              </Card>
            </Section>
          );
        })}
      </main>
    </>
  );
}
