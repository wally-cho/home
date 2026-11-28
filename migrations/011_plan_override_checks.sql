-- '이 달만' 예외. 건너뛰기가 아니면 금액이 있어야 한다.
--
-- 금액도 없고 건너뛰기도 아닌 예외는 아무 뜻이 없는데 화면에는 '수정됨' 표시가 남는다
-- (getPlan의 overridden은 예외 행이 있는지만 본다).
--
-- 사전 점검(0행이어야 한다):
--   SELECT * FROM plan_override
--    WHERE amount < 0 OR ym NOT REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$'
--       OR (skipped = 0 AND amount IS NULL);
ALTER TABLE plan_override
  ADD CONSTRAINT ck_ovr_amount  CHECK (amount >= 0),
  ADD CONSTRAINT ck_ovr_ym      CHECK (ym REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT ck_ovr_meaning CHECK (skipped = 1 OR amount IS NOT NULL);
