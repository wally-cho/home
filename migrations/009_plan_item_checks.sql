-- 계획 항목의 값 범위를 DB에서도 막는다.
--
-- 앱이 검증하지만(lib/validate.ts) 서버 액션은 화면 밖에서도 불린다. 시작월이 '2026-8'로
-- 들어가면 월 문자열 비교('2026-08' <= '2026-09')가 조용히 틀린다 - 오류 없이 항목이
-- 엉뚱한 달에서 사라진다.
--
-- CHECK는 행을 바꾸지 않는다. 기존 행이 어기면 이 ALTER가 통째로 실패하고(3819)
-- 테이블은 그대로다. 파일 하나에 ALTER 하나다 - 실패한 파일은 기록되지 않아 고치고
-- 다시 돌리면 여기부터 이어간다.
--
-- 사전 점검(0행이어야 한다):
--   SELECT id FROM plan_item
--    WHERE amount < 0 OR pay_day NOT BETWEEN 1 AND 32
--       OR start_ym NOT REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$'
--       OR end_ym   NOT REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$'
--       OR start_ym > end_ym;
ALTER TABLE plan_item
  ADD CONSTRAINT ck_item_amount   CHECK (amount >= 0),
  ADD CONSTRAINT ck_item_pay_day  CHECK (pay_day BETWEEN 1 AND 32),
  ADD CONSTRAINT ck_item_start_ym CHECK (start_ym REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT ck_item_end_ym   CHECK (end_ym   REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT ck_item_range    CHECK (start_ym <= end_ym);
