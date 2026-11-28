-- 읽을거리 - 피드의 가져오기 상태.
--
-- 피드 목록(이름·주소·분류·추천 묶음)은 코드에 있다(lib/reading/catalog.ts). 카탈로그에 피드를
-- 더하는 데 마이그레이션이 필요 없게, 이 표는 slug로 그 피드의 **가져오기 상태**만 든다.
-- 줄은 처음 구독할 때 만든다(INSERT IGNORE). slug = 'link'는 링크 저장용 가상 피드다 -
-- 피드 밖의 글도 feed_item 한 곳에 두어 보관이 같은 모양으로 돈다. 그 줄은 가져오지 않는다.
--
-- fetched_at은 실패해도 올린다 - 안 올리면 죽은 피드를 화면을 열 때마다 두드린다. fail_count로
-- 간격을 3시간 → 6 → 12 → 24로 늘리고 성공하면 0이다. lease_until은 둘이 거의 동시에 열 때
-- 같은 피드를 두 번 받지 않게 하는 임대다(UPDATE ... WHERE가 원자적이라 잠금이 없다).
-- last_modified는 받은 문자열을 그대로 돌려보낸다(날짜로 바꾸지 않는다).
CREATE TABLE feed (
  id            INT UNSIGNED     NOT NULL AUTO_INCREMENT,
  book_id       INT UNSIGNED     NOT NULL DEFAULT 1,
  slug          VARCHAR(40)      NOT NULL,
  etag          VARCHAR(200)     NULL,
  last_modified VARCHAR(64)      NULL,
  fetched_at    DATETIME         NULL,
  fetch_error   VARCHAR(200)     NULL,
  fail_count    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  lease_until   DATETIME         NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_feed_slug (book_id, slug),
  CONSTRAINT ck_feed_slug CHECK (slug REGEXP '^[a-z0-9][a-z0-9-]{0,39}$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
