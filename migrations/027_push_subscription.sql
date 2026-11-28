-- 알림 - 기기마다 하나인 웹 푸시 구독. 플랫폼의 것이다(영역이 아니다). 사람별이다.
--
-- endpoint는 브라우저가 정한 푸시 서버 주소다. 길이 상한이 표준에 없어 긴 칸으로 두고, UNIQUE는
-- sha256(endpoint) hex에 건다. 같은 기기에서 다시 오면(앱을 열 때마다 맞춘다) 갈아끼운다 - 한
-- 기기를 둘이 번갈아 쓰면 사람도 바뀐다.
--
-- 푸시 서버가 404·410을 주면 줄을 지우지 않고 gone_at을 적는다. 브라우저의 getSubscription()은 죽은
-- 구독을 계속 돌려줄 수 있어서, 지우면 앱을 열 때마다 맞추기가 그것을 다시 저장해 살려낸다. gone_at이
-- 있는 endpoint가 다시 오면 저장하지 않고 '다시 구독하라'고 돌려준다(새 구독은 endpoint가 다르다).
-- 보낼 때와 기기 수를 셀 때는 gone_at이 없는 줄만 본다.
-- 저장 전에 호스트를 허용 목록으로 거른다(lib/validate.ts) - 서버가 이 주소로 POST한다.
CREATE TABLE push_subscription (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  book_id       INT UNSIGNED    NOT NULL DEFAULT 1,
  kakao_id      VARCHAR(32)     NOT NULL,
  endpoint      VARCHAR(1024)   NOT NULL,
  endpoint_hash CHAR(64)        CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  p256dh        VARCHAR(128)    NOT NULL,
  auth          VARCHAR(64)     NOT NULL,
  label         VARCHAR(40)     NULL,
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_ok_at    DATETIME        NULL,
  gone_at       DATETIME        NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_push_endpoint (endpoint_hash),
  KEY idx_push_person (book_id, kakao_id),
  CONSTRAINT ck_push_endpoint CHECK (endpoint LIKE 'https://%')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
