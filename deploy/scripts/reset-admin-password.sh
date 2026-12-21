#!/usr/bin/env bash
# 重置 Server Ops Center 管理员密码（忘记密码时使用）。在宿主机以 root 执行：
#   sudo bash /www/wwwroot/vps/server-ops/scripts/reset-admin-password.sh [--disable-mfa]
# 生成 16 位随机密码写入 secrets/initial_admin_password（600），撤销所有会话，下次登录强制改密。
# --disable-mfa：同时关闭两步验证（验证器丢失时使用）
set -euo pipefail
[ "$(id -u)" = "0" ] || { echo "请以 root 执行"; exit 1; }
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
EXTRA=""
[ "${1:-}" = "--disable-mfa" ] && EXTRA="--disable-mfa"
PWF="$ROOT/secrets/initial_admin_password"
umask 077
openssl rand -base64 24 | tr -d '/+=\n' | cut -c1-16 > "$PWF.new"
chown 10013:10013 "$PWF.new"; chmod 600 "$PWF.new"; mv -f "$PWF.new" "$PWF"
docker compose stop app
trap 'docker compose start app >/dev/null' EXIT
docker compose run --rm --no-deps --entrypoint node app tools/reset-admin.mjs $EXTRA
echo "$(date -Is) admin password reset from host ${EXTRA}" >> ./logs/emergency.log
echo "新密码已写入 $PWF ，查看：cat $PWF"
