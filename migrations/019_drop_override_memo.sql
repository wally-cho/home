-- plan_override.memo 를 지운다.
--
-- '이 달만' 예외에 메모를 다는 자리였는데 쓰는 코드가 한 번도 없었다. 읽기만 했다
-- (COALESCE(o.memo, i.memo)). 2026-11-28 운영 덤프에서 예외 행 자체가 0개였다.
--
-- 값이 하나라도 있으면 아무것도 바꾸지 않고 멈춘다(018과 같은 방식).
-- 018과 파일을 나눈 것은 파일 하나에 ALTER 하나 원칙 때문이다 - 두 번째 ALTER만
-- 실패하면 다시 돌릴 때 앞의 것을 또 지우려다 깨진다.
--
-- **새 코드를 배포한 뒤에 적용한다.** 817ef01 이미지의 getPlan은 이 칸을 읽는다.
-- 그래서 번호가 015~017(새 코드가 읽는 쪽, 배포 전에 건다) 뒤다. 배포 절차:
--   npm run migrate -- --until 017 → 새 이미지 배포 → npm run migrate
-- 되돌리려면:
--   ALTER TABLE plan_override ADD COLUMN memo VARCHAR(40) NULL AFTER skipped;
SET @guard_019 = IF(
  EXISTS (SELECT 1 FROM plan_override WHERE memo IS NOT NULL),
  'SELECT * FROM `019 중단 - plan_override.memo에 값이 있다`',
  'DO 0');
PREPARE guard_019 FROM @guard_019;
EXECUTE guard_019;
DEALLOCATE PREPARE guard_019;

ALTER TABLE plan_override
  DROP COLUMN memo;
