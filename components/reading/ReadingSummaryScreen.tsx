'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { BUNDLES, type BundleKey } from '@/lib/reading/catalog';
import { applyBundle, refreshReadingNow, saveSubscriptions } from '@/lib/actions';
import type { ReadingItem, ReadingStatus } from '@/lib/reading/read';
import { unwrap } from '@/lib/result';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { IconButton } from '../ui/IconButton';
import { Section } from '../ui/Section';
import { useToast } from '../ui/Toast';
import { ArticleRow } from './ArticleRow';
import { ArticleSkeletonGroups } from './ArticleSkeleton';
import { GROUP_TITLES, PAGE, ago, readingRows, readingTime, runs } from './format';
import { useSaveToggle } from './useSaveToggle';

const REFRESH = <path d="M20 12a8 8 0 11-2.3-5.6M20 4v5h-5" />;

/**
 * 읽을거리 요약 `/reading`. 구독한 곳의 최근 7일 글을 오늘 · 어제 · 지난 며칠로 묶는다.
 * 비울 것이 없는 목록이다 - 안 읽은 개수·모두 읽음·묶음 머리의 개수가 없다.
 *
 * 화면을 열 때 3시간 넘은 피드가 있으면 서버가 지금 있는 글로 이 화면을 먼저 보내고(`syncing`)
 * 다 가져오면 새 목록으로 갈아끼운다(일정과 같다).
 */
export function ReadingSummaryScreen({
  items,
  subscribed,
  status,
  syncing,
  now,
  today,
}: {
  items: ReadingItem[];
  /** 내가 구독한 피드 수 */
  subscribed: number;
  status: ReadingStatus;
  syncing?: boolean;
  now: number;
  today: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [shown, setShown] = useState(PAGE);
  const [refreshing, startRefresh] = useTransition();
  const [fetching, setFetching] = useState(false);
  // 추천 칩을 누른 순간 빈 상태를 걷고 처음 가져오는 화면으로 넘어간다
  const [joining, setJoining] = useState(false);
  const { isSaved, toggle } = useSaveToggle(items);
  // 서버가 구독을 받아 새 화면을 줄 때까지만 - 구독이 생기면 서버의 syncing이 이어받는다
  const busy = !!syncing || refreshing || fetching || (joining && subscribed === 0);

  const rows = readingRows(items, today);
  const groups = runs(rows.slice(0, shown));
  const hasMore = rows.length > shown;

  /** 지금 당장 가져오기. 10분 안에 가져온 피드와 실패해 물러나 있는 피드는 서버가 건너뛴다 - 아무것도 안 했으면 그렇게 말한다 */
  const refresh = async () => {
    if (fetching) return;
    setFetching(true);
    try {
      const { fetched, failed } = unwrap(await refreshReadingNow());
      if (fetched === 0 && failed === 0) toast('방금 가져왔습니다');
      else startRefresh(() => router.refresh());
    } catch (e) {
      toast((e as Error).message || '가져오지 못했습니다');
    } finally {
      setFetching(false);
    }
  };

  const join = async (key: BundleKey, label: string) => {
    setJoining(true);
    try {
      const { subscribed: list } = unwrap(await applyBundle(key));
      toast(`${label} ${list.length}곳을 구독했습니다`, async () => {
        try {
          // 구독이 없던 화면에서 눌렀으니 그때 켠 것 = 지금 켜진 것 전부
          unwrap(await saveSubscriptions([]));
          setJoining(false);
          startRefresh(() => router.refresh());
        } catch (e) {
          toast((e as Error).message || '되돌리지 못했습니다');
        }
      });
      startRefresh(() => router.refresh());
    } catch (e) {
      setJoining(false);
      toast((e as Error).message || '구독하지 못했습니다');
    }
  };

  if (subscribed === 0 && !joining) {
    return (
      <main className="ui-screen reading">
        <Card>
          <div className="ui-empty reading-empty">
            <p>구독할 곳을 고르세요</p>
            <div className="reading-bundles">
              {BUNDLES.map((b) => (
                <button
                  key={b.key}
                  type="button"
                  className="ui-chipbtn"
                  onClick={() => void join(b.key, b.label)}
                >
                  {b.label}
                </button>
              ))}
            </div>
            <Link className="ui-btn is-text" href="/reading/settings">
              직접 고르기
            </Link>
          </div>
        </Card>
      </main>
    );
  }

  const first = items.length === 0 && busy;
  const syncText = first
    ? '처음 가져오는 중'
    : busy
      ? '가져오는 중'
      : status.fetchedAt
        ? `${ago(status.fetchedAt, now)} 가져옴`
        : '';
  const allFailed = subscribed > 0 && status.failing >= subscribed;

  return (
    <main className="ui-screen reading">
      <div className="reading-sync">
        {status.failing > 0 && !busy ? (
          <Link className="reading-sync-text" href="/reading/settings">
            {syncText}
            <span className="neg">
              {syncText ? ' · ' : ''}
              {status.failing}곳 가져오지 못함
            </span>
          </Link>
        ) : (
          <span className="reading-sync-text">{syncText}</span>
        )}
        <IconButton
          label="지금 가져오기"
          aria-busy={busy || undefined}
          disabled={busy}
          spin={busy}
          onClick={() => void refresh()}
          icon={REFRESH}
        />
      </div>

      {first && <ArticleSkeletonGroups groups={[4, 3]} />}

      {!first && rows.length === 0 && (
        <Card>
          {allFailed ? (
            <EmptyState text="글을 가져오지 못했습니다" action={{ label: '다시 시도', onClick: () => void refresh() }} />
          ) : (
            <EmptyState
              text="최근 7일 새 글이 없습니다"
              action={{ label: '구독 보기', href: '/reading/settings' }}
            />
          )}
        </Card>
      )}

      {groups.map((g, i) => (
        <Section key={`${g.key}-${i}`} title={GROUP_TITLES[g.key]}>
          <Card flush>
            {g.list.map((a) => (
              <ArticleRow
                key={a.id}
                article={a}
                time={readingTime(a, g.key, now)}
                saved={isSaved(a)}
                onToggleSave={() => void toggle(a)}
              />
            ))}
          </Card>
        </Section>
      ))}

      {rows.length > 0 &&
        (hasMore ? (
          <Button variant="text" className="reading-more" onClick={() => setShown((n) => n + PAGE)}>
            더 보기
          </Button>
        ) : (
          <p className="reading-end">지난 7일 것은 여기까지</p>
        ))}
    </main>
  );
}
