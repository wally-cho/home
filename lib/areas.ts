/**
 * home은 둘만의 플랫폼이고, 가계부와 일정은 그 위에 얹힌 **영역**이다.
 * 앞문은 허브(`/`)이고, 모든 영역은 아래의 계약을 지켜서 붙는 날부터 원래 있던 것처럼 보인다.
 *
 * 영역을 하나 붙이려면
 *   1. 아래 `AREAS`에 한 줄
 *   2. `app/<slug>/` 아래 탭 페이지 + `layout.tsx`(`AreaLayout`) + 탭마다 `loading.tsx`
 *   3. 허브 카드에 상태를 낸다면 `lib/hub.ts`의 `SUMMARIES`에 함수 하나(서버 전용)
 *   4. 설정이 있으면 `app/<slug>/settings`
 *   5. 빠른 실행이 있으면 그 시트를 `components/platform/quick-hosts.tsx`에 등록
 *   6. `components/icons.tsx`에 아이콘
 * 상단 영역 스위치·허브 카드·하단 네비·빠른 실행·재검증 경로·톱니가 전부 이 표를 읽는다.
 *
 * 이 파일은 클라이언트도 읽는다. DB 코드를 섞지 않는다.
 */

/** 영역 식별색. 허브 카드와 스위치 타일의 아이콘 바탕에만 쓴다 - 영역 안 화면에는 쓰지 않는다 */
export type AreaHue = 'a0' | 'a1' | 'a2' | 'a3' | 'a4' | 'a5' | 'a6' | 'a7';

/** components/icons.tsx 의 키 */
export type IconKey =
  | 'wallet'
  | 'gauge'
  | 'receipt'
  | 'sheet'
  | 'card'
  | 'calendar'
  | 'list'
  | 'home'
  | 'check'
  | 'archive'
  | 'book'
  | 'bookmark';

export type AreaTab = {
  /** 경로의 둘째 칸. 빈 문자열이면 영역의 첫 화면(= 요약) */
  seg: string;
  label: string;
  icon: IconKey;
};

export type QuickAction = {
  /** 버튼 글자. '생활비 기록', '할 일 추가' */
  label: string;
  /** 시트의 키(`components/platform/quick-hosts.tsx`). 허브에서도 같은 시트를 연다 */
  sheet: string;
};

export type Area = {
  /** 경로의 첫 칸. 바꾸지 않는다 - 홈 화면에 저장된 주소가 깨진다 */
  slug: string;
  /** 2~4글자. 스위치 타일과 허브 카드 제목 */
  name: string;
  icon: IconKey;
  hue: AreaHue;
  /**
   * 시간 축. 'month'면 상단에 월 선택이 붙고 그 영역의 화면들이 한 달을 공유한다.
   * 허브는 축이 없다 - 허브는 언제나 '지금'을 보여준다
   */
  axis: 'month' | 'none';
  /** 1~4. 첫 탭은 '요약'. 빠른 실행이 있으면 2 또는 4. 1이면 하단 네비 없음 */
  tabs: AreaTab[];
  quick: QuickAction | null;
  /** 허브 카드에 상태 한 줄을 내는가. 구현은 lib/hub.ts 의 표에 둔다(서버 전용) */
  summary: boolean;
  /** /<slug>/settings 가 있는가. 없으면 영역 안에서 톱니를 그리지 않는다 */
  settings: boolean;
};

export const WALLET: Area = {
  slug: 'wallet',
  name: '가계부',
  icon: 'wallet',
  hue: 'a1',
  axis: 'month',
  // 기록을 요약 바로 옆에 두는 것은 매일 쓰는 순서이기 때문이다 -
  // 계획은 한 달에 몇 번 열고, 기록은 하루에도 몇 번 연다
  tabs: [
    { seg: '', label: '요약', icon: 'gauge' },
    { seg: 'log', label: '기록', icon: 'receipt' },
    { seg: 'plan', label: '계획', icon: 'sheet' },
    { seg: 'loans', label: '대출', icon: 'card' },
  ],
  quick: { label: '생활비 기록', sheet: 'entry' },
  summary: true,
  settings: true,
};

// 탭이 하나라 하단 네비가 없다. 조회 전용이라 빠른 실행도 없다 -
// 원본은 각자의 구글·네이버에 있고, [+]를 두면 눌러놓고 "왜 안 만들어지지" 하게 된다
export const SCHEDULE: Area = {
  slug: 'schedule',
  name: '일정',
  icon: 'calendar',
  hue: 'a2',
  axis: 'month',
  tabs: [{ seg: '', label: '일정', icon: 'calendar' }],
  quick: null,
  summary: true,
  settings: true,
};

/**
 * 둘이 같이 보는 할 일 목록. 누가·언제까지만 붙이고 끝내면 체크한다.
 * 달이 아니라 지금이라 월 축이 없고, 바꿀 것(구성원)은 서비스 설정에 있어 영역 설정이 없다
 */
export const TODO: Area = {
  slug: 'todo',
  name: '할 일',
  icon: 'check',
  hue: 'a4',
  axis: 'none',
  tabs: [
    { seg: '', label: '요약', icon: 'check' },
    { seg: 'done', label: '끝낸 일', icon: 'archive' },
  ],
  quick: { label: '할 일 추가', sheet: 'todo' },
  summary: true,
  settings: false,
};

/**
 * IT 글 모아 읽기. 구독은 사람마다 다르다(디자이너와 백엔드 개발자가 각자 고른다). 달이 아니라
 * 지금이라 월 축이 없다. 빠른 실행은 링크 저장, 설정은 구독 고르기다
 */
export const READING: Area = {
  slug: 'reading',
  name: '읽을거리',
  icon: 'book',
  hue: 'a5',
  axis: 'none',
  tabs: [
    { seg: '', label: '요약', icon: 'book' },
    { seg: 'saved', label: '보관', icon: 'bookmark' },
  ],
  quick: { label: '링크 저장', sheet: 'reading' },
  summary: true,
  settings: true,
};

/**
 * 기본 순서. 서비스 설정에서 바꾼 순서(DB `area_pref`, lib/area-prefs.ts)가 있으면 그것이 이긴다.
 * 순서가 곧 허브 카드·스위치 타일·빠른 실행 줄의 순서다
 */
// 매일 여는 것이 앞이다
export const AREAS: Area[] = [WALLET, TODO, SCHEDULE, READING];

/**
 * 영역 계약을 어긴 곳. 비어 있으면 지킨 것이다.
 *   - 탭은 1~4개, 첫 탭은 영역의 첫 화면(seg '')
 *   - 탭이 둘 이상이면 첫 탭 이름은 '요약'
 *   - 빠른 실행이 있으면 탭은 1, 2, 4 - `[+]`가 하단 네비 가운데에 와야 한다(3이면 한쪽으로 치우친다)
 */
export function contractErrors(area: Area): string[] {
  const out: string[] = [];
  const n = area.tabs.length;
  if (n < 1 || n > 4) out.push(`${area.slug}: 탭은 1~4개다(${n}개)`);
  if (n > 0 && area.tabs[0].seg !== '') out.push(`${area.slug}: 첫 탭은 영역의 첫 화면이다`);
  if (n > 1 && area.tabs[0].label !== '요약') out.push(`${area.slug}: 첫 탭 이름은 '요약'이다`);
  if (area.quick && n === 3) out.push(`${area.slug}: 빠른 실행이 있으면 탭은 2 또는 4다`);
  return out;
}

// 표를 읽는 순간 확인한다. 어기면 빌드와 첫 요청에서 바로 깨진다 - 한쪽으로 치우친 [+]가
// 운영에 나간 뒤에 알게 되는 것보다 낫다
const broken = AREAS.flatMap(contractErrors);
if (broken.length) throw new Error(`영역 계약 위반: ${broken.join(' / ')}`);

export function areaBySlug(slug: string | undefined | null): Area | undefined {
  return AREAS.find((a) => a.slug === slug);
}

/** 경로가 속한 영역. 허브·서비스 설정·로그인처럼 영역 밖이면 undefined */
export function areaOfPath(pathname: string): Area | undefined {
  return areaBySlug(pathname.split('/')[1]);
}

export function hrefOf(area: Area, tab: AreaTab): string {
  return tab.seg ? `/${area.slug}/${tab.seg}` : `/${area.slug}`;
}

/**
 * 영역의 탭 경로. 쓰기 액션이 끝나고 다시 그릴 곳이다(액션은 여기에 영역 설정과 허브를 더한다).
 * 영역을 늘려도 고칠 일이 없도록 표에서 만든다 - 손으로 적어두면 새 화면만 옛 데이터를 보여준다.
 */
export function pathsOf(area: Area): string[] {
  return area.tabs.map((t) => hrefOf(area, t));
}

/** 영역 설정 주소. 설정이 없는 영역이면 null - 톱니를 그리지 않는다 */
export function settingsHrefOf(area: Area): string | null {
  return area.settings ? `/${area.slug}/settings` : null;
}

/** 허브의 빠른 실행 줄에 넣는 최대 수. 넘으면 앞의 셋 */
export const QUICK_MAX = 3;

/** 하단 네비가 있는가. 탭이 하나면 고를 것이 없어 그리지 않는다 */
export function hasNav(area: Area): boolean {
  return area.tabs.length > 1;
}
