# home

부부 둘이 쓰는 사이트. 모바일 웹.

**영역**을 여러 개 담는다. 영역은 상단 왼쪽 스위치로 고르고, 하단 칸은 지금 영역의
화면이 쓴다.

| 영역 | 무엇 | 경로 |
|---|---|---|
| **가계부** | 월 계획 · 생활비 기록 · 대출 상환표 | `/wallet` |
| **할 일** | 둘이 같이 보는 목록. 누가·언제까지만 붙이고 끝내면 체크한다. 반복(매일·매주·매달) | `/todo` |
| **일정** | 부부 각자의 캘린더를 끌어와 한 곳에서 본다. 조회만 한다 | `/schedule` |
| **읽을거리** | 각자 고른 IT 피드의 새 글 · 보관 · 링크 저장. 정한 시각에 새 글 알림 | `/reading` |

설정도 영역마다 따로다 - `/wallet/settings`, `/schedule/settings`, `/reading/settings`(구독 고르기). 상단 톱니가
지금 영역의 설정을 연다.

## 가계부

세 곳에 흩어져 있던 것을 합친다.

| 축 | 하는 일 | 경로 |
|---|---|---|
| **월 계획** | 항목 → 세부항목 2단. 결제일·지급 수단·기간. 잔액은 계산값 | `/wallet/plan` |
| **생활비 기록** | 그 달 기록 목록과 카테고리 칩(합계·건수, 누르면 거른다). 검색은 모든 달의 메모·카테고리·수단을 찾고 숫자만 넣으면 그 금액도 찾는다. 유동 예산에서 얼마 남았나 | `/wallet/log` |
| **대출 상환표** | 은행이 준 표를 그대로 넣고 계획에 그 달 값을 제안. 표가 없는 대출은 원금·이자를 고친다 | `/wallet/loans` |

할 일은 `/todo`(요약)와 `/todo/done`(끝낸 일). 허브의 `+ 할 일 추가`가 허브 위에서 시트를 연다.
구성원 이름과 사람색은 서비스 설정에서 고친다.

이번 달 결론은 가계부 요약(`/wallet`)에 있다. `/`는 허브다 - 영역마다 상태 카드가 있고 바닥의 `+ 생활비 기록`이 허브 위에서 기록 시트를 연다. 영역 순서와 계정은 서비스 설정(`/settings`).

## 일정

구글 캘린더를 설정에서 연결하면 읽어온다. **읽기만 하고 만들거나 고치지 않는다.**
매시 정각(KST)에 알림의 1분 틱이 가져오고(운영 컨테이너에서만), 화면을 열 때 마지막 동기화가
24시간을 넘었으면 그때도 가져온다. 새로고침 버튼은 즉시 가져온다. 크론을 따로 두지 않는다. 화면은 하나다 - 달력 아래에 고른 날부터 그 달 끝까지의
목록이 붙는다(옛 `/schedule/list`는 `/schedule`로 보낸다). 사람은 색으로 구분한다.
`생일 빼고` 칩을 켜면 제목에 `생일`이 든 일정을 숨긴다(이 기기에 기억한다).

네이버 캘린더도 설정에서 연결한다. 네이버에는 OAuth가 없어 CalDAV로 붙고,
2단계 인증 안에서 만드는 **앱 비밀번호**를 쓴다 - 캘린더에만 쓰이고 따로 폐기된다.

## 읽을거리

피드 목록(국내외 기술 블로그 · 디자인 · IT 뉴스 · AI)은 코드에 있다(`lib/reading/catalog.ts`). 구독·보관은
사람마다 따로다. 요약(`/reading`)은 내가 구독한 피드의 최근 글, 보관(`/reading/saved`)은 보관한 글과
`[+] 링크 저장`으로 넣은 글. 피드는 화면을 열 때 3시간 넘은 것만 가져온다 - 본문·요약은 저장하지 않는다.

## 알림

웹 푸시. 서비스 설정의 `알림`에서 켜고 시각(출근길 · 점심 · 퇴근길 · 자기 전 · 직접)과 요일을 고른다.
`가계부 · 생활비 기록`을 켜면 상대가 생활비를 새로 기록할 때마다, `일정 · 새 일정`을 켜면 상대 캘린더에
새 일정이 동기화될 때마다(한 번에 여럿이면 가장 가까운 것 + 외 N건으로 하나) 알림이 온다.
iPhone은 홈 화면에 추가한 앱에서만 받는다. 정해진 시각의 알림은 앱 안의 1분 틱이 보낸다 - 운영
컨테이너에서만 돈다(`NOTIFY_TICK=on`). VAPID 키는 SSM `/home/prod/VAPID_*`에 두고, 없으면 알림만 꺼진다.

## 스택

TypeScript · Next.js 16 App Router (`output: 'standalone'`) · Tailwind v4 ·
MySQL(`mysql2` + 직접 쓴 SQL, ORM 없음) · Auth.js v5 카카오.
그래프는 차트 라이브러리 없이 서버에서 SVG로 그린다.

런타임 의존성은 `next`, `react`, `react-dom`, `mysql2`, `next-auth`, `feedsmith`(피드 파서),
`web-push`(웹 푸시) 일곱 개다.

## 화면 구조

| 어디 | 무엇 |
|---|---|
| `app/page.tsx` | 허브 - 영역마다 상태 카드 + 바닥의 빠른 실행 줄 |
| `app/settings` | 서비스 설정 - 구성원, 알림, 영역 순서·보이기, 계정·로그아웃 |
| `instrumentation.ts` | 서버가 뜰 때 알림의 1분 틱을 시작한다(`NOTIFY_TICK=on`일 때만) |
| `public/sw.js` | 서비스 워커 - 웹 푸시 받기와 알림 누르기만 |
| `app/<영역>/layout.tsx` | 영역의 뼈대(상단 바·하단 네비·토스트·빠른 실행 시트)를 `AreaLayout`으로 한 번 그린다 |
| `app/<영역>/<탭>/loading.tsx` | 탭을 누르면 바로 뜨는 그 화면 모양의 스켈레톤 |
| `components/ui/` | 원시 컴포넌트(시트, 토스트, 카드, 목록 줄, 금액, 키패드, 월 격자 ...) |
| `components/platform/` | 허브, 서비스 설정, 빠른 실행 시트 등록부 |
| `components/shell/` | 영역 뼈대 - 상단 바·영역 스위치, 하단 네비, 월 고르기 |
| `components/<영역>/` | 영역 화면(`components/wallet/`, `components/todo/` ...) |
| `app/styles/` | `tokens.css`(색·글꼴·간격) + `platform.css` + 화면별 CSS. `app/globals.css`가 불러온다 |

## 개발

```shell
npm run tunnel        # RDS로 SSH 터널 (13306). .env.local에 RDS_HOST가 있어야 한다
npm run dev           # 3001 포트
npm run migrate       # migrations/*.sql 적용
npm run migrate -- --until 017   # 그 번호까지만 (배포 순서는 CLAUDE.md '배포는 세 단계다')
npm run loans:import  # data/*.csv 상환표 넣기
npm run typecheck && npm run lint && npm run build
npm run test:db:up    # 테스트용 MySQL 8.4 (127.0.0.1:13307, 운영과 무관)
npm test              # unit · dom · db 세 갈래. db 갈래는 돌 때마다 자기 DB를 만들고 지운다
```

`.env.local`이 필요하다. 값은 AWS SSM `/home/prod/*`에 있다.

**로컬에서는 DB를 쓰지 않는다.** 개발 DB가 따로 없고 RDS의 같은 `home`
데이터베이스가 곧 서비스 데이터다. 터널은 마이그레이션과 임포트가 필요할 때만 연다.
푸시 전 검증은 `typecheck`·`lint`·`build`와 `docker build`로 한다 - 그 넷은 DB에 붙지 않는다.

## 배포

master에 push하면 GitHub Actions가 이미지를 만들어 EC2에 올린다.
자세한 절차와 삭제 방법은 `infra/`.

마이그레이션이 옛 이미지가 읽는 칸을 지울 때는 세 단계다 - `npm run migrate -- --until 017` →
배포 → `npm run migrate`(018 이후). 코드만 되돌릴 때는 덤프를 복원하지 않고
`infra/rollback-redesign.sql`을 먼저 돌린다. 이유는 `CLAUDE.md`의 '배포는 세 단계다'.

## 문서

| 파일 | 무엇 |
|---|---|
| [CLAUDE.md](./CLAUDE.md) | 작업 규칙, 글쓰기 컨벤션, 설계에서 지키는 결정, 데이터 모델 |
| `CLAUDE.local.md` | 인프라 식별자와 실제 금액. 리포가 public이라 커밋하지 않는다 |
