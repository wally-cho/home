// unit 테스트는 DB에 붙지 않는다. 셸에 DATABASE_URL이 남아 있으면(터널을 연 채로
// 테스트를 돌리면) 실수로 쿼리가 나가는 순간 운영 데이터를 만진다. 아예 지워서
// 그런 쿼리가 "DATABASE_URL이 없습니다"로 바로 깨지게 한다.
delete process.env.DATABASE_URL;
