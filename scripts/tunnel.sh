#!/bin/sh
# 운영 RDS로 가는 SSH 터널. 127.0.0.1:13306 → RDS:3306 (tium 호스트를 거친다)
#
#   npm run tunnel
#
# RDS 주소는 리포에 적지 않는다(public이다). .env.local의 RDS_HOST에서 읽는다.
# 셸에 RDS_HOST가 이미 있으면 그것을 쓴다.
set -eu

if [ -z "${RDS_HOST:-}" ] && [ -f .env.local ]; then
  RDS_HOST=$(sed -n 's/^RDS_HOST=//p' .env.local | tail -n 1 | tr -d '"'"'"' \r')
fi

if [ -z "${RDS_HOST:-}" ]; then
  echo 'RDS_HOST가 없습니다. .env.local에 RDS_HOST=<RDS 엔드포인트>를 적으세요 (값은 CLAUDE.local.md).' >&2
  exit 1
fi

echo "터널: 127.0.0.1:13306 -> ${RDS_HOST}:3306 (via tium)"
exec ssh -L "13306:${RDS_HOST}:3306" -N tium
