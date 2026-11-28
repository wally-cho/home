-- 읽을거리 - 보관. 사람별이다. 피드 글이든 링크 저장한 글(slug 'link' 피드)이든 같은 모양이다.
--
-- 보관 해제는 deleted_at을 적는 소프트 삭제다 - 5초 되돌리기가 원래 saved_at 그대로 살린다
-- (보관 목록의 자리가 바뀌지 않는다). 다시 보관하면 deleted_at을 지우고 saved_at을 지금으로 한다.
-- 글을 지울 때(60일 정리) 해제된 줄은 같이 지워진다. 살아 있는 보관이 있는 글은 정리가 건너뛴다.
CREATE TABLE feed_save (
  book_id    INT UNSIGNED    NOT NULL DEFAULT 1,
  kakao_id   VARCHAR(32)     NOT NULL,
  item_id    BIGINT UNSIGNED NOT NULL,
  saved_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME        NULL,
  PRIMARY KEY (book_id, kakao_id, item_id),
  KEY idx_save_list (book_id, kakao_id, deleted_at, saved_at),
  KEY idx_save_item (item_id),
  CONSTRAINT fk_save_item FOREIGN KEY (item_id) REFERENCES feed_item (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
