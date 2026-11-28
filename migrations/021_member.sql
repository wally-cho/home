-- 구성원. 카카오 회원번호에 이름과 색을 붙이는 **표시용** 표다.
--
-- 누가 들어올 수 있는지는 여전히 환경변수 ALLOWED_KAKAO_IDS가 정한다. 이 표에 줄이 있어도
-- 허용 목록에 없으면 못 들어온다. 줄은 **로그인할 때** 카카오 닉네임으로 만들고(auth.ts의
-- signIn), 그 전에 화면이 읽으면 '구성원 N'으로 만든다(lib/members.ts의 getMembers). 그래서
-- 리포에 실제 회원번호를 시드로 넣지 않는다 - 리포가 public이고, 번호는 앱마다 달라 다른
-- 서비스에서 가져올 수도 없다.
--
-- 할 일의 담당, 나중에는 가계부 '누가 썼나'와 일정 사람 색이 이 한 곳을 본다.
-- hue는 사람색 표(lib/people.ts의 PERSON_COLORS, 6색)의 번호다. 카테고리 색과 다른 표다 -
-- 사람은 한 화면에 둘뿐이라 서로 확실히 갈려야 한다. 이름은 화면에서 8자까지 받는다.
--
-- name_set은 **사람이 설정에서 이름을 고쳤는가**다. 0이면 이름은 카카오 닉네임이나 '구성원 N'
-- 자리표시이고, 닉네임을 알게 될 때마다(로그인, 세션이 있는 요청) 그것으로 바꾼다. 1이면 다시는
-- 덮어쓰지 않는다. 둘 다 이미 세션이 있어 로그인 콜백이 한동안 안 도는데, 그 사이 화면이 먼저
-- '구성원 1·2'를 만들어 두면 닉네임이 영영 안 들어가던 것을 막는다.
CREATE TABLE member (
  book_id    INT UNSIGNED     NOT NULL DEFAULT 1,
  kakao_id   VARCHAR(32)      NOT NULL,
  name       VARCHAR(12)      NOT NULL,
  hue        TINYINT UNSIGNED NOT NULL DEFAULT 0,
  sort_order SMALLINT         NOT NULL DEFAULT 0,
  name_set   TINYINT(1)       NOT NULL DEFAULT 0,
  PRIMARY KEY (book_id, kakao_id),
  CONSTRAINT ck_member_hue  CHECK (hue <= 5),
  CONSTRAINT ck_member_name CHECK (CHAR_LENGTH(TRIM(name)) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
