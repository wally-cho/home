-- 015가 만든 hue를 채운다. 다시 돌려도 같은 결과다(행의 다른 값은 건드리지 않는다).
--
-- 숨기지 않은 것부터 sort_order 순으로 0,1,2,3,4,5,7 (6은 건너뛴다), '기타'(is_fallback)는 6.
-- 일곱 개를 넘는 숨긴 카테고리는 다시 0부터 돈다 - 입력 격자에 안 나오는 것들이라
-- 겹쳐도 격자에서는 구분이 깨지지 않는다.
UPDATE category c
  JOIN (SELECT id,
               ROW_NUMBER() OVER (PARTITION BY book_id
                                  ORDER BY hidden_at IS NOT NULL, sort_order, id) AS rn
          FROM category WHERE is_fallback = 0) x ON x.id = c.id
   SET c.hue = ELT(((x.rn - 1) % 7) + 1, 0, 1, 2, 3, 4, 5, 7);

UPDATE category SET hue = 6 WHERE is_fallback = 1;
