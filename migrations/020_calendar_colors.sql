-- 캘린더 사람 색을 새 팔레트로 옮긴다. 데이터만 바꾼다(스키마 변화 없음).
--
-- 옛 색은 6px 점으로 찍으면 회색과 구분이 안 됐다(흰 바탕 대비 2.4~3.2, 분홍 #c98ba0이 제일
-- 나빴다). 새 색은 디자인 토큰의 카테고리 글자색이고 대비 6.1~7.0이다(lib/calendar.ts의 CAL_COLORS).
--
-- 같은 자리끼리 옮긴다(옛 i번째 → 새 i번째). 그 밖의 색(누가 손으로 바꾼 값)은 그대로 둔다.
-- 다시 돌려도 같다 - 새 색은 옛 색 목록에 없다. 두 이미지 모두와 호환된다: 색은 화면에 그대로
-- 칠하는 문자열일 뿐이고, 옛 이미지가 새로 연결하는 소스만 옛 색을 받는다.
UPDATE calendar_source
   SET color = CASE LOWER(color)
                 WHEN '#5b8def' THEN '#2a5ba0'
                 WHEN '#c98ba0' THEN '#9c2d69'
                 WHEN '#7a9e7e' THEN '#146b74'
                 WHEN '#c9a227' THEN '#8f5400'
               END
 WHERE LOWER(color) IN ('#5b8def', '#c98ba0', '#7a9e7e', '#c9a227');
