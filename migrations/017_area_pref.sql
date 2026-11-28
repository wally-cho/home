-- 영역의 순서와 숨기기. 서비스 설정에서 고르고 두 사람이 함께 쓴다.
--
-- 행은 있어도 되고 없어도 된다. 행이 없는 영역은 lib/areas.ts의 AREAS 순서로 뒤에
-- 보이는 상태로 붙는다 - 새 영역을 배포하면 아무것도 안 해도 바로 나타난다.
-- slug는 코드의 표를 가리킬 뿐 FK가 없다. 표에서 빠진 영역의 행은 읽을 때 무시한다.
CREATE TABLE area_pref (
  book_id    INT UNSIGNED NOT NULL DEFAULT 1,
  slug       VARCHAR(20)  NOT NULL,
  sort_order SMALLINT     NOT NULL,
  hidden     TINYINT(1)   NOT NULL DEFAULT 0,
  PRIMARY KEY (book_id, slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
