#!/usr/bin/env bash
# 紧急关闭访问白名单（被自己锁在外面时使用）。在宿主机部署目录执行：sudo bash scripts/allowlist-disable.sh
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose stop app
docker compose run --rm --no-deps --entrypoint node app tools/allowlist-disable.mjs
docker compose start app
echo "$(date -Is) allowlist disabled from host" >> ./logs/emergency.log
