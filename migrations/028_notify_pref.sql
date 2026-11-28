-- 알림 - 사람 x 종류의 설정. 종류는 코드의 표다(lib/notify/kinds.ts의 key, 바꾸지 않는다).
-- 행이 없으면 종류의 기본값이다.
--
-- at_min은 KST 분(0~1439, 08:30 = 510)이다. TIME으로 두지 않는다 - DATETIME이 Date로 오는 것과
-- 같은 종류의 변환을 없앤다. days는 요일 비트(일=bit0 … 토=bit6, JS getDay()와 같은 순서),
-- 매일 127, 평일 62. 사건형 종류는 둘 다 NULL이다. 앱이 먼저 막고 CHECK가 마지막 그물이다.
CREATE TABLE notify_pref (
  book_id    INT UNSIGNED      NOT NULL DEFAULT 1,
  kakao_id   VARCHAR(32)       NOT NULL,
  kind       VARCHAR(40)       NOT NULL,
  enabled    TINYINT(1)        NOT NULL,
  at_min     SMALLINT UNSIGNED NULL,
  days       TINYINT UNSIGNED  NULL,
  updated_at DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (book_id, kakao_id, kind),
  CONSTRAINT ck_pref_min  CHECK (at_min IS NULL OR at_min < 1440),
  CONSTRAINT ck_pref_days CHECK (days IS NULL OR days BETWEEN 1 AND 127)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
