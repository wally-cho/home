-- 카테고리에 색 번호를 준다(0~7). 화면의 칸·막대·점이 같은 색을 쓴다.
--
-- id로 계산하지 않는다. 003이 카테고리를 지우고 새로 넣어 id에 구멍이 있고, id % 8은
-- 실제로 '기타'와 '식비'를 같은 색으로 만들었다. 색은 저장된 값이어야 이름을 바꾸거나
-- 순서를 옮겨도 그대로 남는다. 설정에서 바꾸지 않는다(화면에 노출하지 않는 값).
--
-- 값은 다음 파일(016)이 채운다. 파일 하나에 ALTER 하나다 - ADD COLUMN은 다시 돌 수 없어서
-- 채우기와 섞으면 채우기만 실패했을 때 이 파일을 다시 못 돌린다.
--
-- 기본값 6은 '기타'의 회색이다. 이 컬럼을 모르는 코드(817ef01 이미지로 되돌렸을 때)가
-- 카테고리를 넣어도 실패하지 않고, 쓰던 색을 뺏지 않는 중립색을 받는다.
--
-- '기타'(is_fallback)는 book마다 하나뿐이다. 숨길 수 없는 갈 곳이라 둘이면 어느 쪽인지
-- 알 수 없다. 지금까지는 003의 INSERT 한 줄이 그것을 지켰다.
ALTER TABLE category
  ADD COLUMN hue TINYINT UNSIGNED NOT NULL DEFAULT 6 AFTER sort_order,
  ADD CONSTRAINT ck_category_hue CHECK (hue <= 7),
  ADD UNIQUE KEY uk_category_fallback ((IF(is_fallback = 1, book_id, NULL)));
