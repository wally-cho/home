-- 읽을거리 - 구독. **사람(카카오 회원번호)별이다** - 영역 순서처럼 둘이 같은 것이 아니라, 디자이너와
-- 백엔드 개발자가 각자 읽을 곳을 고른다. 끊으면 줄을 지운다(되살릴 상태가 없다).
CREATE TABLE feed_sub (
  book_id    INT UNSIGNED NOT NULL DEFAULT 1,
  kakao_id   VARCHAR(32)  NOT NULL,
  feed_id    INT UNSIGNED NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (book_id, kakao_id, feed_id),
  KEY idx_sub_feed (feed_id),
  CONSTRAINT fk_sub_feed FOREIGN KEY (feed_id) REFERENCES feed (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
