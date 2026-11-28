-- 읽을거리 - 가져온 글. 제목·링크·시각만 둔다. **본문과 요약은 저장하지 않는다**(요약은 나중 일이고,
-- 그때 칸을 새 번호로 더한다).
--
-- guid_hash는 guid → 링크 → 제목+날짜 중 앞의 것의 sha256(hex)이고 피드 안에서만 유일하다 -
-- 다른 피드의 같은 기사는 둘 다 남는다(어느 피드에서 왔는지가 화면에 나온다).
-- sort_at = 게시 시각, 없거나 미래면 처음 본 시각. 목록과 묶음은 이것으로 한다.
-- first_seen_at은 알림의 '새 글' 기준이다(피드는 날짜를 거슬러 적는다).
--
-- 60일 지난 글은 그 피드를 가져올 때 지운다. 누구라도 보관한 글은 남긴다(feed_save).
CREATE TABLE feed_item (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  feed_id       INT UNSIGNED    NOT NULL,
  guid_hash     CHAR(64)        CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  title         VARCHAR(200)    NOT NULL,
  url           VARCHAR(700)    NOT NULL,
  published_at  DATETIME        NULL,
  sort_at       DATETIME        NOT NULL,
  first_seen_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_item_guid (feed_id, guid_hash),
  KEY idx_item_feed_sort (feed_id, sort_at),
  KEY idx_item_feed_seen (feed_id, first_seen_at),
  CONSTRAINT fk_item_feed FOREIGN KEY (feed_id) REFERENCES feed (id),
  CONSTRAINT ck_item_url   CHECK (url REGEXP '^https?://'),
  CONSTRAINT ck_item_title CHECK (CHAR_LENGTH(TRIM(title)) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
