#!/usr/bin/env node
// migrations/*.sql 중 아직 적용 안 된 것을 순서대로 적용한다.
//
//   npm run migrate                    적용
//   npm run migrate -- --until 017     017까지만 적용 (그 뒤 번호는 남긴다)
//   npm run migrate:status             적용 현황만 보기
//
// --until은 배포 순서 때문에 있다. 어떤 마이그레이션은 새 이미지가 뜬 **뒤에** 돌아야 한다
// (옛 이미지가 읽는 칸을 지우는 018·019). 그런 파일은 번호를 뒤에 두고, 배포 전에는
// 그 앞 번호까지만 건다: migrate --until 017 → 새 이미지 배포 → migrate.
//
// SSH 터널이 열려 있어야 한다:
//   npm run tunnel   (RDS 주소는 .env.local의 RDS_HOST - 리포에 적지 않는다)

import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = join(ROOT, 'migrations');
const statusOnly = process.argv.includes('--status');

// --until <버전>: 파일 이름이 그 버전 이하인 것만. '017'이면 '017_area_pref'까지, '018_...'은 남긴다
const untilAt = process.argv.indexOf('--until');
const until = untilAt >= 0 ? process.argv[untilAt + 1] : null;
if (untilAt >= 0 && (!until || !/^\d{3}/.test(until))) {
  console.error('--until 뒤에 버전을 적으세요 (예: --until 017)');
  process.exit(1);
}
const withinUntil = (version) => !until || version.slice(0, until.length) <= until;

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL이 없습니다. .env.local을 확인하세요.');
  process.exit(1);
}

let conn;
try {
  conn = await mysql.createConnection({
    uri: url,
    multipleStatements: true, // 마이그레이션 파일은 여러 문장이다
    timezone: 'Z',
  });
} catch (e) {
  console.error('DB 접속 실패:', e.message);
  console.error('\nSSH 터널이 열려 있나요?');
  console.error('  npm run tunnel');
  process.exit(1);
}

await conn.query("SET time_zone = '+00:00'");
await conn.query(`
  CREATE TABLE IF NOT EXISTS schema_migration (
    version    VARCHAR(50) NOT NULL,
    applied_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (version)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

const [applied] = await conn.query('SELECT version FROM schema_migration');
const appliedSet = new Set(applied.map((r) => r.version));

const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();

const pending = files.filter((f) => {
  const v = f.replace(/\.sql$/, '');
  return !appliedSet.has(v) && withinUntil(v);
});
const held = files.filter((f) => !appliedSet.has(f.replace(/\.sql$/, '')) && !pending.includes(f));

if (statusOnly) {
  for (const f of files) {
    const v = f.replace(/\.sql$/, '');
    console.log(`${appliedSet.has(v) ? '  적용됨' : '  대기중'}  ${f}`);
  }
  await conn.end();
  process.exit(0);
}

if (held.length > 0) console.log(`--until ${until} 이라 남겨둠: ${held.join(', ')}`);

if (pending.length === 0) {
  console.log('적용할 마이그레이션이 없습니다.');
  await conn.end();
  process.exit(0);
}

for (const file of pending) {
  const version = file.replace(/\.sql$/, '');
  const sql = await readFile(join(MIGRATIONS_DIR, file), 'utf8');
  process.stdout.write(`적용 중  ${file} ... `);
  try {
    await conn.query(sql);
    await conn.query(
      'INSERT INTO schema_migration (version) VALUES (?) ON DUPLICATE KEY UPDATE version = version',
      [version],
    );
    console.log('완료');
  } catch (e) {
    console.log('실패');
    console.error(`\n${file} 적용 중 오류:\n  ${e.message}\n`);
    // 이후 마이그레이션은 건드리지 않는다. 고치고 다시 돌리면 이어서 간다.
    await conn.end();
    process.exit(1);
  }
}

const [tables] = await conn.query('SHOW TABLES');
console.log(`\n테이블 ${tables.length}개:`);
console.log(
  tables
    .map((t) => '  ' + Object.values(t)[0])
    .sort()
    .join('\n'),
);

await conn.end();
