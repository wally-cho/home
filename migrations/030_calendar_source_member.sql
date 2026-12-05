-- 일정 소스의 주인 구성원(카카오 회원번호). 새 일정 알림(`schedule.new`)이 "주인을 뺀 구성원"에게 가려면
-- 소스와 구성원을 이어야 하는데, owner는 화면에 뜨는 이름일 뿐이라 설정에서 따로 바뀐다.
--
-- 연결할 때 적는다(lib/calendar.ts의 upsertSource): owner 이름과 같은 이름의 구성원이 있으면 그 사람,
-- 없으면 연결한 사람. 이 칸이 비어 있는 옛 줄은 알림을 만들 때 이름으로 찾고, 못 찾으면 그 소스의
-- 새 일정은 알리지 않는다(주인에게 자기 일정을 알리느니 안 보낸다). 다시 연결하면 채워진다.
--
-- 더하기만 한다 - NULL 허용 칸이라 옛 이미지가 그대로 견딘다. 배포 전에 걸면 된다.
ALTER TABLE calendar_source ADD COLUMN kakao_id VARCHAR(32) NULL AFTER owner;
