-- '이 달부터' 금액. 음수와 잘못된 월을 막는다.
--
-- 사전 점검(0행이어야 한다):
--   SELECT * FROM plan_amount
--    WHERE amount < 0 OR from_ym NOT REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$';
ALTER TABLE plan_amount
  ADD CONSTRAINT ck_amount_amount  CHECK (amount >= 0),
  ADD CONSTRAINT ck_amount_from_ym CHECK (from_ym REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$');
