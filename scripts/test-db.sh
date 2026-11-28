#!/bin/sh
# 테스트용 MySQL 8.4 컨테이너. 운영 DB와 무관하다.
#
#   npm run test:db:up    띄운다 (이미 있으면 다시 시작만 한다)
#   npm run test:db:down  지운다
#
# 포트 13307에 연다. 13306은 운영 DB로 가는 SSH 터널이라 쓰지 않는다.
# 127.0.0.1에만 묶는다 - 같은 네트워크의 다른 기기에서 붙을 이유가 없다.
set -eu

NAME=home-test-mysql
PORT=13307

case "${1:-up}" in
  up)
    if docker ps --format '{{.Names}}' | grep -qx "$NAME"; then
      echo "$NAME 이미 떠 있습니다 (127.0.0.1:$PORT)"
    elif docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; then
      docker start "$NAME" >/dev/null
    else
      docker run -d --name "$NAME" \
        -e MYSQL_ROOT_PASSWORD=test \
        -e MYSQL_DATABASE=home_test \
        -p "127.0.0.1:$PORT:3306" \
        mysql:8.4 >/dev/null
    fi
    printf '기다리는 중'
    i=0
    until docker exec "$NAME" mysql -uroot -ptest -h127.0.0.1 -e 'SELECT 1' >/dev/null 2>&1; do
      i=$((i + 1))
      if [ "$i" -gt 90 ]; then
        echo ' 시간 초과'
        docker logs --tail 30 "$NAME"
        exit 1
      fi
      printf '.'
      sleep 1
    done
    echo " 준비됨 - mysql://root:test@127.0.0.1:$PORT/home_test"
    ;;
  down)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    echo "$NAME 지웠습니다"
    ;;
  *)
    echo "사용법: $0 [up|down]" >&2
    exit 2
    ;;
esac
