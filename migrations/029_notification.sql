-- 알림 - 한 사람에게 한 번 보낸 것. 보낸 기록이자 아웃박스이자 중복 방지 키다.
--
-- dedupe_key에 UNIQUE를 건다('reading.digest:<회원번호>:2026-11-28'). 틱은 줄을 **먼저 넣어 선점하고**
-- (INSERT ... ON DUPLICATE KEY UPDATE id = id, 새 줄이 들어갔을 때만 - insertId > 0) 트랜잭션 밖에서 보낸다.
-- INSERT IGNORE를 쓰지 않는다 - 중복 말고 CHECK 위반까지 경고로 삼킨다. 틱이 두 번 돌아도,
-- 컨테이너가 잠깐 둘 떠도 한 번만 나간다. 'sending'인 채 2분 지난 줄은 다시 보내지 않고 failed로
-- 닫는다 - 받았는지 모르는 것을 다시 보내면 중복이다(알림은 "최대 한 번"이 낫다).
-- 사건형은 쓰는 트랜잭션 안에서 'pending'으로 넣고 커밋 뒤에 보낸다(5분 넘은 pending은 버린다).
-- 새 글이 0이면 'skipped'로 적고 보내지 않는다 - 다시 시도하지 않게 기록은 남긴다.
-- 기기마다 줄을 쪼개지 않는다. 기기 중 하나라도 받으면 sent다. 90일 지난 줄은 틱이 하루 한 번 지운다.
CREATE TABLE notification (
  id         BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  book_id    INT UNSIGNED     NOT NULL DEFAULT 1,
  kakao_id   VARCHAR(32)      NOT NULL,
  kind       VARCHAR(40)      NOT NULL,
  dedupe_key VARCHAR(120)     NOT NULL,
  title      VARCHAR(80)      NOT NULL,
  body       VARCHAR(200)     NOT NULL,
  url        VARCHAR(200)     NOT NULL,
  status     VARCHAR(10)      NOT NULL,
  attempts   TINYINT UNSIGNED NOT NULL DEFAULT 0,
  error      VARCHAR(300)     NULL,
  created_at DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at    DATETIME         NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_notification_dedupe (book_id, dedupe_key),
  KEY idx_notification_status (status, created_at),
  KEY idx_notification_person (book_id, kakao_id, kind, created_at),
  CONSTRAINT ck_notification_status CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
  CONSTRAINT ck_notification_url    CHECK (url LIKE '/%' AND url NOT LIKE '//%')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
