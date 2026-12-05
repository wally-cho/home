/**
 * 알림 종류 표. `lib/areas.ts`처럼 표 하나에 줄을 더하면 설정 화면·틱·발송이 따라온다.
 *
 *   daily  사람이 정한 시각에 하루 한 번(1분 틱이 보낸다). 빌더가 0이면 보내지 않는다
 *   event  무슨 일이 생겼을 때(쓰는 트랜잭션 안에서 아웃박스에 넣고 커밋 뒤에 보낸다). 자기 행동은
 *          자기에게 알리지 않는다. 켜고 끄는 것은 받는 사람의 설정이다
 *
 * key는 바꾸지 않는다 - notify_pref·notification이 문자열로 들고 있다. 새 daily 종류는
 * lib/notify/builders.ts에 빌더를 함께 등록한다.
 *
 * 이 파일은 클라이언트도 읽는다(서비스 설정의 알림 섹션). DB 코드를 섞지 않는다.
 */

type KindBase = {
  key: string;
  /** AREAS의 slug */
  area: string;
  label: string;
  /**
   * 행이 없을 때. 기기 권한은 토글을 누를 때 묻으므로 시각형은 꺼진 채로 시작하고, 켜면 기본 시각·요일
   * (읽을거리는 출근길 08:00 · 매일)로 켜진다
   */
  defaultOn: boolean;
  /** 푸시 서버가 들고 있을 시간(초). 아침 요약이 오후에 오면 의미가 없다 */
  ttl: number;
  /** 눌렀을 때 열 곳. 같은 출처의 경로 */
  url: string;
};

export type NotifyKind =
  | (KindBase & { type: 'daily'; /** KST 분 */ defaultAt: number; /** 요일 비트 */ defaultDays: number })
  | (KindBase & { type: 'event' });

/** 요일 비트: 일 = bit0 … 토 = bit6 (JS getDay()와 같은 순서) */
export const DAYS_EVERY = 127;
/** 월~금. 공휴일은 모른다 */
export const DAYS_WEEKDAYS = 62;

/** 시각 칩. '직접'은 화면이 시각 입력으로 받는다 */
export const NOTIFY_TIMES: { label: string; min: number }[] = [
  { label: '출근길', min: 8 * 60 },
  { label: '점심', min: 12 * 60 + 30 },
  { label: '퇴근길', min: 18 * 60 + 30 },
  { label: '자기 전', min: 22 * 60 },
];

export const NOTIFY_KINDS: NotifyKind[] = [
  {
    key: 'reading.digest',
    area: 'reading',
    label: '기사 볼 시간',
    type: 'daily',
    defaultOn: false,
    defaultAt: 8 * 60,
    defaultDays: DAYS_EVERY,
    ttl: 4 * 60 * 60,
    url: '/reading',
  },
  {
    // 상대가 생활비를 새로 기록했을 때(lib/writes.ts의 enqueueEntryNotice). 고치기·지우기는 알리지 않는다
    key: 'wallet.entry',
    area: 'wallet',
    label: '생활비 기록',
    type: 'event',
    defaultOn: false,
    ttl: 24 * 60 * 60,
    url: '/wallet/log',
  },
  {
    // 상대 캘린더에 새 일정이 생겨 동기화됐을 때(lib/calendar.ts의 enqueueScheduleNotices). 한 번에 하나
    key: 'schedule.new',
    area: 'schedule',
    label: '새 일정',
    type: 'event',
    defaultOn: false,
    ttl: 24 * 60 * 60,
    url: '/schedule',
  },
];

export function kindByKey(key: string): NotifyKind | undefined {
  return NOTIFY_KINDS.find((k) => k.key === key);
}

/** 푸시 Topic(같은 주제의 아직 안 간 메시지를 새 것이 갈아끼운다). URL-safe base64 글자, 32자 이하 */
export function topicOf(key: string): string {
  return key.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 32);
}
