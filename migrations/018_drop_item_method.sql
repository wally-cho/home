-- plan_item.method_id 를 지운다.
--
-- 항목 단위로 그룹의 지급 수단을 덮어쓰는 예외 자리였는데 한 번도 쓰이지 않았다.
-- 쓰는 화면도 없고 저장하는 코드도 없었다(읽기만 하고 버렸다). 2026-11-28 운영 덤프에서
-- 22행 전부 NULL이었다. 남겨두면 "항목마다 수단이 다를 수 있다"고 읽히고, deleteMethod는
-- 아무도 안 쓰는 칸을 매번 세야 한다.
--
-- **값이 하나라도 있으면 아무것도 바꾸지 않고 멈춘다.** 아래 PREPARE가 그 경우에만
-- 없는 테이블을 SELECT해서 오류를 낸다. 오류 문구가 곧 이유다. 그때는 그 행을 사람이 본다.
--
-- **새 코드를 배포한 뒤에 적용한다.** 817ef01 이미지의 getPlan은 이 칸을 조인한다.
-- 그래서 번호가 015~017(새 코드가 읽는 쪽, 배포 전에 건다) 뒤다. 배포 절차:
--   npm run migrate -- --until 017 → 새 이미지 배포 → npm run migrate
-- 되돌리려면:
--   ALTER TABLE plan_item ADD COLUMN method_id INT UNSIGNED NULL AFTER amount,
--     ADD CONSTRAINT fk_item_method FOREIGN KEY (method_id) REFERENCES method (id);
SET @guard_018 = IF(
  EXISTS (SELECT 1 FROM plan_item WHERE method_id IS NOT NULL),
  'SELECT * FROM `018 중단 - plan_item.method_id에 값이 있다`',
  'DO 0');
PREPARE guard_018 FROM @guard_018;
EXECUTE guard_018;
DEALLOCATE PREPARE guard_018;

ALTER TABLE plan_item
  DROP FOREIGN KEY fk_item_method,
  DROP COLUMN method_id;
