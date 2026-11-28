#!/bin/bash
# EC2의 /home/ubuntu/infra/deploy-home.sh 로 둔다 (chmod +x).
# GitHub Actions가 SSH로 호출한다:
#   ./deploy-home.sh chokyumin/home:v0.0.0-abc1234
#
# tium 자원은 아무것도 건드리지 않는다.
#   - tium-network에 붙지 않는다 (home-network를 따로 만든다)
#   - tium의 nginx 설정을 고치지 않는다
#   - /home/prod/* SSM 파라미터만 읽는다
#
# 삭제 절차는 infra/teardown-home.sh

set -euo pipefail

IMAGE="${1:?사용법: deploy-home.sh <docker-image>}"
INFRA_DIR="/home/ubuntu/infra"
ENV_FILE="$INFRA_DIR/home.env"
COMPOSE="$INFRA_DIR/docker-compose.home.yml"
REGION="ap-northeast-2"

ssm() {
  aws ssm get-parameter --name "$1" --with-decryption --region "$REGION" \
    --query Parameter.Value --output text
}

# 없어도 되는 값. **파라미터가 없을 때만**(ParameterNotFound) 빈 값이고 그 기능만 꺼진다(알림의 VAPID
# 키 - 없으면 보내지 않는다). 권한·리전 같은 다른 오류는 배포를 멈춘다 - 조용히 알림이 꺼지면 안 된다
ssm_opt() {
  local err out
  err=$(mktemp)
  if out=$(aws ssm get-parameter --name "$1" --with-decryption --region "$REGION" \
    --query Parameter.Value --output text 2>"$err"); then
    rm -f "$err"
    printf '%s' "$out"
    return 0
  fi
  if grep -q ParameterNotFound "$err"; then
    rm -f "$err"
    return 0
  fi
  cat "$err" >&2
  rm -f "$err"
  return 1
}

echo "[1/4] home-network 확인"
docker network inspect home-network >/dev/null 2>&1 || docker network create home-network

echo "[2/4] SSM에서 환경변수 수집 (/home/prod/* 만)"
umask 077
# heredoc 안의 $(...)가 실패해도 set -e는 멈추지 않는다. 실패해야 하는 값은 먼저 변수로 받는다
VAPID_PUBLIC_KEY=$(ssm_opt /home/prod/VAPID_PUBLIC_KEY)
VAPID_PRIVATE_KEY=$(ssm_opt /home/prod/VAPID_PRIVATE_KEY)
VAPID_SUBJECT=$(ssm_opt /home/prod/VAPID_SUBJECT)
# 업로드가 없으므로 S3 값은 없다.
# NOTIFY_TICK=on은 여기에만 둔다 - 알림의 1분 틱이 운영 컨테이너에서만 돈다(로컬 dev는 운영 DB를 본다).
cat > "$ENV_FILE" <<EOF
DATABASE_URL=$(ssm /home/prod/DATABASE_URL)
ORIGIN_VERIFY_SECRET=$(ssm /home/prod/ORIGIN_VERIFY_SECRET)
AUTH_SECRET=$(ssm /home/prod/AUTH_SECRET)
AUTH_KAKAO_ID=$(ssm /home/prod/KAKAO_CLIENT_ID)
AUTH_KAKAO_SECRET=$(ssm /home/prod/KAKAO_CLIENT_SECRET)
AUTH_URL=https://home.devckm.kr
AUTH_TRUST_HOST=true
ALLOWED_KAKAO_IDS=$(ssm /home/prod/ALLOWED_KAKAO_IDS)
GOOGLE_CLIENT_ID=$(ssm /home/prod/GOOGLE_CLIENT_ID)
GOOGLE_CLIENT_SECRET=$(ssm /home/prod/GOOGLE_CLIENT_SECRET)
NOTIFY_TICK=on
VAPID_PUBLIC_KEY=${VAPID_PUBLIC_KEY}
VAPID_PRIVATE_KEY=${VAPID_PRIVATE_KEY}
VAPID_SUBJECT=${VAPID_SUBJECT}
EOF

chmod 600 "$ENV_FILE"

echo "[3/4] 이미지 받고 컨테이너 교체: $IMAGE"
docker pull "$IMAGE"
DOCKER_IMAGE="$IMAGE" docker compose -f "$COMPOSE" up -d --force-recreate

echo "[4/4] 헬스체크"
for i in $(seq 1 30); do
  if docker exec home node -e \
    "require('http').get('http://127.0.0.1:3001/api/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))" 2>/dev/null; then
    echo "정상 기동 (${i}초)"
    # dangling 이미지만 지운다. tium 이미지는 태그가 붙어 있어 대상이 아니다
    docker image prune -f >/dev/null 2>&1 || true
    exit 0
  fi
  sleep 1
done

echo "헬스체크 실패. 최근 로그:"
docker logs --tail 50 home
exit 1
