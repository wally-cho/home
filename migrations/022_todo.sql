-- 할 일. 둘이 같이 보는 목록이다. 누가 할지(assignee, NULL = 같이)와 언제까지(due_on)만 붙인다.
--
-- 반복은 배치 없이 돈다. 반복 할 일을 끝내면 같은 트랜잭션에서 다음 회차 한 줄을 만들고,
-- 끝낸 줄의 next_id가 그 회차를 가리킨다. 끝낸 것을 되돌리면 다음 회차가 아직 손대지 않은
-- 상태(updated_at IS NULL, done_at IS NULL)면 지우고, 손댔으면 원래 줄을 반복 없이 연다 -
-- 반복은 언제나 한 줄만 들고 있어야 둘 다 끝냈을 때 회차가 둘로 갈라지지 않는다.
--
-- updated_at은 **사람이 내용을 고친 시각**이다. ON UPDATE를 걸지 않는다 - 끝내기·되돌리기·
-- 지우기는 done_at·deleted_at이 따로 적고, updated_at이 NULL인 것으로 "자동으로 만든 뒤
-- 손대지 않았다"를 안다.
--
-- 반복 규칙은 세 모양만 받는다. RRULE 전체를 해석하지 않는다(상환표를 계산하지 않는 것과 같은 이유):
--   daily · weekly:<0-6>(0 = 일요일) · monthly:<1-31> · monthly:32(말일)
-- 앱이 먼저 막고(lib/validate.ts) CHECK가 마지막 그물이다.
--
-- 목록 조회는 (book_id, deleted_at IS NULL) 아래에서 열린 것(done_at IS NULL)을 기한 순으로,
-- 끝낸 것을 최근 순으로 읽는다. entry 인덱스와 같은 이유로 deleted_at을 앞에 둔다.
CREATE TABLE todo (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  book_id      INT UNSIGNED    NOT NULL DEFAULT 1,
  title        VARCHAR(60)     NOT NULL,
  memo         VARCHAR(200)    NULL,
  assignee     VARCHAR(32)     NULL,
  due_on       DATE            NULL,
  repeat_rule  VARCHAR(20)     NULL,
  done_at      DATETIME        NULL,
  done_by      VARCHAR(32)     NULL,
  created_by   VARCHAR(32)     NULL,
  created_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME        NULL,
  deleted_at   DATETIME        NULL,
  next_id      BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  KEY idx_todo_list (book_id, deleted_at, done_at, due_on),
  KEY idx_todo_next (next_id),
  CONSTRAINT fk_todo_next FOREIGN KEY (next_id) REFERENCES todo (id) ON DELETE SET NULL,
  CONSTRAINT ck_todo_title  CHECK (CHAR_LENGTH(TRIM(title)) > 0),
  CONSTRAINT ck_todo_repeat CHECK (
    repeat_rule REGEXP '^(daily|weekly:[0-6]|monthly:([1-9]|[12][0-9]|3[0-2]))$'
  ),
  CONSTRAINT ck_todo_done   CHECK ((done_at IS NULL) = (done_by IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
