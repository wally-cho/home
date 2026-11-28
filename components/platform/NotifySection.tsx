'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { areaBySlug } from '@/lib/areas';
import { saveNotifyPref, sendTestPush } from '@/lib/actions';
import { DAYS_EVERY, DAYS_WEEKDAYS, NOTIFY_TIMES } from '@/lib/notify/kinds';
import type { NotifyPrefState, NotifyState } from '@/lib/notify/state';
import { unwrap } from '@/lib/result';
import { useToast } from '../ui/Toast';
import { Section } from '../ui/Section';
import { Card } from '../ui/Card';
import { Switch } from '../ui/Switch';
import { Skeleton } from '../ui/Skeleton';
import { AreaTile } from '../shell/AreaTile';
import {
  askPermission,
  deviceEndpoint,
  deviceState,
  subscribeDevice,
  unsubscribeDevice,
  type DeviceState,
} from './push-client';

type Pref = { key: string; enabled: boolean; atMin: number; days: number };

/** 이 기기 상태 줄(design-spec m-3). 막힌 상태에서는 꺼진 토글을 켤 수 없다 */
const DEVICE: Record<DeviceState, { text: string; sub?: string; dot: string; blocked: boolean }> = {
  nokey: { text: '이 서버에서는 알림을 보낼 수 없습니다', dot: 'is-off', blocked: true },
  ios: {
    text: 'iPhone은 홈 화면에 추가해야 받습니다',
    sub: '공유 › 홈 화면에 추가',
    dot: 'is-neg',
    blocked: true,
  },
  unsupported: { text: '이 브라우저는 알림을 지원하지 않습니다', dot: 'is-off', blocked: true },
  denied: {
    text: '이 기기 · 권한 거부됨',
    sub: '기기 설정 › home › 알림에서 켜세요',
    dot: 'is-neg',
    blocked: true,
  },
  on: { text: '이 기기 · 받는 중', dot: 'is-on', blocked: false },
  lost: { text: '이 기기 · 연결이 끊겼습니다', dot: 'is-neg', blocked: false },
  default: { text: '이 기기 · 아직 받지 않음', dot: 'is-off', blocked: false },
};

const FAIL_ON = '알림을 켜지 못했습니다';
const TEST_LOCK_MS = 5000;
// 서버가 이 기기의 구독을 갖고 있지 않다는 답(lib/actions.ts의 sendTestPush). 상태 줄을 '연결이 끊겼습니다'로
const NO_DEVICE = '알림을 받을 기기가 없습니다';
// 푸시 서버가 404·410을 줬다 - 브라우저의 구독도 죽었으므로 풀고 새로 받게 한다
const GONE = '구독이 만료됐습니다. 알림을 다시 켜 주세요';
const LOST = '이 기기의 연결이 끊겼습니다';

const hhmm = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const daysLabel = (days: number) =>
  days === DAYS_WEEKDAYS ? '평일' : days === DAYS_EVERY ? '매일' : '정한 요일';

function toPref(p: NotifyPrefState): Pref {
  return { key: p.key, enabled: p.enabled, atMin: p.atMin ?? 0, days: p.days ?? DAYS_EVERY };
}

/**
 * 서비스 설정의 `알림` 섹션. 줄은 알림 종류 표(`lib/notify/kinds.ts`)를 읽어 그린다 - 영역 이름이나
 * 종류 키를 여기 적지 않는다. 종류가 늘면 줄이 늘고, `daily`면 시각·요일 칩이 붙고 `event`면 토글만.
 *
 * 권한은 토글을 켜는 그 탭의 핸들러 안에서 묻는다(iOS는 제스처 밖의 요청을 무시한다).
 * 설정 저장은 다른 설정처럼 줄 세운다 - 한 번에 하나씩 가장 새 상태만 보내고, 실패하면 서버가
 * 마지막으로 받아 준 상태로 되돌린다.
 */
export function NotifySection({ notify }: { notify: NotifyState | null }) {
  // 읽지 못했으면 섹션 자리만 지킨다 - 알림 때문에 서비스 설정이 무너지면 안 된다
  if (!notify) {
    return (
      <Section title="알림" className="svc-notify">
        <Card flush id="notify">
          <div className="ntf-device" role="status">
            <i className="ntf-dot is-off" aria-hidden="true" />
            <span className="ntf-device-text">불러오지 못했습니다</span>
          </div>
        </Card>
      </Section>
    );
  }
  return <NotifyBody notify={notify} />;
}

function NotifyBody({ notify }: { notify: NotifyState }) {
  const toast = useToast();
  const { publicKey, canSend } = notify;
  const [device, setDevice] = useState<DeviceState | null>(canSend ? null : 'nokey');
  const { prefs, commit, setLocal } = usePrefQueue(notify.prefs);
  const [asking, setAsking] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const check = useCallback(() => {
    deviceState(canSend ? publicKey : null).then(setDevice, () => setDevice('unsupported'));
  }, [canSend, publicKey]);

  // 기기 설정에서 권한을 켜고 돌아오면 다시 본다
  useEffect(() => {
    if (!canSend) return;
    check();
    const onShow = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [canSend, check]);

  const turnOn = async (p: NotifyPrefState) => {
    // 낙관적으로 켜고 칩을 펼친다. 권한은 첫 await 전에 묻는다 - 제스처 안이어야 한다
    const was = device;
    const perm = was === 'default' ? askPermission() : null;
    setLocal(p.key, { enabled: true });
    setAsking(p.key);
    const back = () => {
      setLocal(p.key, { enabled: false });
      toast(FAIL_ON);
    };
    try {
      if (perm) {
        const answer = await perm;
        if (answer !== 'granted') {
          setDevice(answer === 'denied' ? 'denied' : 'default');
          back();
          return;
        }
      }
      if (was !== 'on') {
        await subscribeDevice(publicKey as string);
        setDevice('on');
      }
      const area = areaBySlug(p.area)?.name;
      commit(p.key, { enabled: true }, FAIL_ON, (pref) =>
        toast(
          `${area ? area + ' ' : ''}알림을 켰습니다` +
            (p.type === 'daily' ? ` · ${daysLabel(pref.days)} ${hhmm(pref.atMin)}` : ''),
        ),
      );
    } catch (err) {
      console.warn('[push] 알림을 켜지 못했습니다', err);
      back();
      check();
    } finally {
      setAsking(null);
    }
  };

  const setOn = (p: NotifyPrefState, on: boolean) => {
    if (on) void turnOn(p);
    else commit(p.key, { enabled: false });
  };

  const reconnect = async () => {
    try {
      await subscribeDevice(publicKey as string);
      setDevice('on');
      toast('이 기기를 다시 연결했습니다');
    } catch (err) {
      console.warn('[push] 다시 연결하지 못했습니다', err);
      toast(FAIL_ON);
      check();
    }
  };

  const test = async () => {
    setTesting(true);
    try {
      // 이 기기 하나로만 보낸다 - 다른 기기에서 울리면 이 기기가 받는지 알 수 없다.
      // 이 기기의 구독이 없으면 보내지 않는다(주소 없이 부르면 내 기기 전부가 울린다)
      const endpoint = await deviceEndpoint();
      if (!endpoint) {
        setDevice('lost');
        toast(LOST);
        return;
      }
      unwrap(await sendTestPush(endpoint));
      toast('테스트 알림을 보냈습니다');
    } catch (e) {
      const msg = (e as Error).message;
      if (msg === GONE) await unsubscribeDevice().catch(() => {});
      if (msg === GONE || msg === NO_DEVICE) setDevice('lost');
      else check();
      toast(msg === GONE ? GONE : '보내지 못했습니다. 잠시 뒤 다시 눌러 주세요');
    } finally {
      // 연타를 막는다
      window.setTimeout(() => setTesting(false), TEST_LOCK_MS);
    }
  };

  const info = device ? DEVICE[device] : null;
  const areas = [...new Set(notify.prefs.map((p) => p.area))];

  return (
    <Section title="알림" className="svc-notify">
      <Card flush id="notify">
        <div className="ntf-device" role="status">
          {info ? (
            <>
              <i className={'ntf-dot ' + info.dot} aria-hidden="true" />
              <span className="ntf-device-text">
                {info.text}
                {info.sub && <small>{info.sub}</small>}
              </span>
              {device === 'lost' && (
                <button type="button" className="ui-btn is-text" onClick={reconnect}>
                  다시 연결
                </button>
              )}
            </>
          ) : (
            <Skeleton h={14} w={120} />
          )}
        </div>

        {/* 키가 없어도 줄은 그린다 - 이런 설정이 있다는 것은 보여야 한다. 켜는 토글만 막힌다 */}
        {areas.map((slug) => {
          const area = areaBySlug(slug);
          return (
            <div key={slug} className="ntf-area">
              {area && (
                <div className="ntf-area-head">
                  <AreaTile area={area} size={24} />
                  {area.name}
                </div>
              )}
              {notify.prefs
                .filter((p) => p.area === slug)
                .map((p) => {
                  const pref = prefs.find((x) => x.key === p.key) as Pref;
                  const busy = asking === p.key;
                  return (
                    <KindRow
                      key={p.key}
                      kind={p}
                      pref={pref}
                      busy={busy}
                      toggle={
                        <Switch
                          className="ntf-switch"
                          label={
                            <>
                              <span className="sr-only">{area?.name}</span> {p.label}
                            </>
                          }
                          checked={pref.enabled}
                          // 켜는 것만 막는다. 이미 켠 것은 어느 상태에서도 끌 수 있다
                          disabled={busy || (!pref.enabled && (!info || info.blocked))}
                          onChange={(on) => setOn(p, on)}
                        />
                      }
                      onChange={(change) => commit(p.key, change)}
                    />
                  );
                })}
            </div>
          );
        })}

        {device === 'on' && (
          <button type="button" className="ntf-test" disabled={testing} onClick={test}>
            {testing ? '보내는 중' : '테스트 알림 보내기'}
          </button>
        )}
      </Card>
    </Section>
  );
}

/**
 * 알림 설정의 줄 세운 즉시 저장. 한 번에 하나씩, 종류마다 가장 새 상태만 보낸다 - 먼저 보낸 것이
 * 나중에 도착해 새 것을 덮지 않게. 실패하면 서버가 마지막으로 받아 준 상태로 되돌린다
 * (직전 탭의 상태가 아니라)
 */
function usePrefQueue(initial: NotifyPrefState[]) {
  const toast = useToast();
  const [prefs, setPrefs] = useState<Pref[]>(() => initial.map(toPref));
  // 화면에 보이는 마지막 상태(빠른 연속 탭도 앞 탭 위에 쌓인다)와 서버가 마지막으로 받아 준 상태
  const current = useRef(prefs);
  const confirmed = useRef(prefs);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const seq = useRef(0);
  // 종류마다 가장 새 저장의 번호
  const latest = useRef<Record<string, number>>({});

  const show = (next: Pref[]) => {
    current.current = next;
    setPrefs(next);
  };

  /** 저장하지 않고 화면만 바꾼다(권한을 묻는 동안 낙관적으로 켠 토글) */
  const setLocal = (key: string, change: Partial<Pref>) =>
    show(current.current.map((p) => (p.key === key ? { ...p, ...change } : p)));

  /** 바꾸고 저장한다. 저장되면 `onSaved` */
  const commit = (
    key: string,
    change: Partial<Pref>,
    failMsg = '저장하지 못했습니다',
    onSaved?: (pref: Pref) => void,
  ) => {
    setLocal(key, change);
    const pref = current.current.find((p) => p.key === key) as Pref;
    const my = ++seq.current;
    latest.current = { ...latest.current, [key]: my };
    queue.current = queue.current.then(async () => {
      if (my !== latest.current[key]) return;
      try {
        unwrap(
          await saveNotifyPref(key, { enabled: pref.enabled, atMin: pref.atMin, days: pref.days }),
        );
        confirmed.current = confirmed.current.map((p) => (p.key === key ? pref : p));
        onSaved?.(pref);
      } catch {
        if (my === latest.current[key]) {
          const back = confirmed.current.find((p) => p.key === key) as Pref;
          show(current.current.map((p) => (p.key === key ? back : p)));
          toast(failMsg);
        }
      }
    });
  };

  return { prefs, commit, setLocal };
}

function KindRow({
  kind,
  pref,
  busy,
  toggle,
  onChange,
}: {
  kind: NotifyPrefState;
  pref: Pref;
  busy: boolean;
  /** 이름 + 토글(`Switch`) */
  toggle: React.ReactNode;
  onChange: (change: Partial<Pref>) => void;
}) {
  const daily = kind.type === 'daily';
  // 같은 시각이 프리셋과 직접 입력 양쪽이면 프리셋 칩이 이긴다
  const preset = NOTIFY_TIMES.find((t) => t.min === pref.atMin);
  // 직접을 고르면 입력칸이 칩 줄 아래에 보인다(지금 시각으로 채워서). showPicker에 기대지 않는다 -
  // 지원이 들쭉날쭉하고, 안 뜨면 눌러도 아무 일이 없는 칩이 된다
  const [custom, setCustom] = useState(!preset);
  const [opened, setOpened] = useState(false);
  const isCustom = custom || !preset;

  return (
    <div className={'ntf-kind' + (pref.enabled ? ' is-on' : '')} aria-busy={busy || undefined}>
      {toggle}
      {daily && (
        <div className="ntf-more" aria-hidden={!pref.enabled || undefined}>
          <div className="ntf-more-in">
            <p className="ntf-when">
              {daysLabel(pref.days)} <span className="num">{hhmm(pref.atMin)}</span>
            </p>
            <div className="ntf-chips" role="radiogroup" aria-label={`${kind.label} 시각`}>
              {NOTIFY_TIMES.map((t) => (
                <button
                  key={t.min}
                  type="button"
                  role="radio"
                  aria-checked={!isCustom && preset?.min === t.min}
                  className="ui-chipbtn"
                  tabIndex={pref.enabled ? undefined : -1}
                  onClick={() => {
                    setCustom(false);
                    onChange({ atMin: t.min });
                  }}
                >
                  <b>{t.label}</b> <span className="num">{hhmm(t.min)}</span>
                </button>
              ))}
              <button
                type="button"
                role="radio"
                aria-checked={isCustom}
                className="ui-chipbtn"
                tabIndex={pref.enabled ? undefined : -1}
                onClick={() => {
                  setCustom(true);
                  setOpened(true);
                }}
              >
                <b>직접</b>
                {isCustom && (
                  <>
                    {' '}
                    <span className="num">{hhmm(pref.atMin)}</span>
                  </>
                )}
              </button>
            </div>
            {isCustom && (
              <input
                type="time"
                className="ntf-time"
                aria-label={`${kind.label} 시각 직접 입력`}
                // 직접을 누른 순간에만 - 처음 열 때 포커스를 가져가지 않는다
                autoFocus={opened}
                tabIndex={pref.enabled ? undefined : -1}
                value={hhmm(pref.atMin)}
                onChange={(e) => {
                  const [h, m] = e.target.value.split(':').map(Number);
                  if (Number.isInteger(h) && Number.isInteger(m)) onChange({ atMin: h * 60 + m });
                }}
              />
            )}
            <div className="ntf-chips" role="radiogroup" aria-label={`${kind.label} 요일`}>
              {[
                { label: '매일', days: DAYS_EVERY },
                { label: '평일', days: DAYS_WEEKDAYS },
              ].map((d) => (
                <button
                  key={d.days}
                  type="button"
                  role="radio"
                  aria-checked={pref.days === d.days}
                  className="ui-chipbtn"
                  tabIndex={pref.enabled ? undefined : -1}
                  onClick={() => onChange({ days: d.days })}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
