-- 개편 마이그레이션(009~022)을 건 DB를 개편 전 이미지(817ef01, 태그 backup/pre-redesign-20261128)가
-- 다시 읽을 수 있게 되돌린다. **행을 하나도 지우지 않는다** - 덤프를 복원하면 마이그레이션 뒤에
-- 들어온 기록을 잃으므로, 코드만 되돌릴 때는 덤프 대신 이것을 쓴다.
--
--   ssh 터널 → mysql ... home < infra/rollback-redesign.sql → 옛 이미지로 deploy-home.sh
--
-- 하는 일은 셋이다.
--   1. 018이 지운 plan_item.method_id(+FK)를 NULL로 다시 붙인다 - 옛 getPlan이 조인하고
--      옛 deleteMethod가 센다
--   2. 019가 지운 plan_override.memo를 NULL로 다시 붙인다 - 옛 getPlan이 읽는다
--   3. schema_migration에서 018·019를 지운다 - 새 이미지를 다시 배포하면 두 파일이 다시 돌고,
--      그 사이 옛 코드가 값을 넣었으면 멈춤 장치가 멈춰 세운다
--
-- 남겨두는 것(옛 코드가 견딘다, 2026-11-28 home_mig 리허설로 확인):
--   009~011 CHECK   옛 코드는 금액을 0 이상, 월을 isYm으로 넣는다. 시작·종료월만 자유 입력이라
--                   잘못 넣으면 이제 저장이 실패한다 - 조용히 틀린 값이 들어가던 것보다 낫다
--   012 uk_group_variable  옛 saveGroup도 '전부 내리고 하나 세우기' 순서라 걸리지 않는다
--   015·016 category.hue   DEFAULT 6이라 옛 INSERT가 그대로 된다. uk_category_fallback도 무관
--   017 area_pref    옛 코드는 모르는 테이블이다
--   020 사람 색      데이터만 바꿨다. 옛 이미지는 색을 문자열로 칠할 뿐이다
--   021·022 member·todo  옛 코드는 모르는 테이블이다. 할 일 화면은 옛 이미지에 없을 뿐 행은 남는다
--
-- 다시 돌려도 된다. 이미 붙어 있으면 건너뛴다(information_schema로 보고 문장을 고른다).

SET @rb_item = IF(
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_schema = DATABASE() AND table_name = 'plan_item' AND column_name = 'method_id'),
  'DO 0',
  'ALTER TABLE plan_item
     ADD COLUMN method_id INT UNSIGNED NULL AFTER amount,
     ADD CONSTRAINT fk_item_method FOREIGN KEY (method_id) REFERENCES method (id)');
PREPARE rb_item FROM @rb_item;
EXECUTE rb_item;
DEALLOCATE PREPARE rb_item;

SET @rb_ovr = IF(
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_schema = DATABASE() AND table_name = 'plan_override' AND column_name = 'memo'),
  'DO 0',
  'ALTER TABLE plan_override ADD COLUMN memo VARCHAR(40) NULL AFTER skipped');
PREPARE rb_ovr FROM @rb_ovr;
EXECUTE rb_ovr;
DEALLOCATE PREPARE rb_ovr;

DELETE FROM schema_migration WHERE version IN ('018_drop_item_method', '019_drop_override_memo');
