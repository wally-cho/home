-- 유동 생활비 그룹은 book마다 하나뿐이다. 일 기록의 예산이 둘이 되면 홈 화면이 성립하지 않는다.
--
-- 지금까지는 saveGroup의 UPDATE 한 줄이 유일한 방어선이었다. 함수 인덱스로 DB 불변식으로 만든다.
-- NULL은 여럿 허용되므로 is_variable = 0 인 행은 걸리지 않는다. 아카이브된 행도 센다 -
-- saveGroup은 새로 지정할 때 아카이브된 행까지 0으로 지우므로 이미 그 상태다.
-- 유니크는 문장 단위로 검사하므로 "전부 0 → 하나 1"을 한 트랜잭션에서 하면 된다.
--
-- 사전 점검(0행이어야 한다):
--   SELECT book_id, COUNT(*) FROM plan_group WHERE is_variable = 1
--    GROUP BY book_id HAVING COUNT(*) > 1;
ALTER TABLE plan_group
  ADD UNIQUE KEY uk_group_variable ((IF(is_variable = 1, book_id, NULL)));
