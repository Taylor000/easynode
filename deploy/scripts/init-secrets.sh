#!/usr/bin/env bash
# 生成 Server Ops Center 运行所需的密钥文件（已存在则不覆盖）。用法：sudo bash init-secrets.sh /www/wwwroot/vps/server-ops/secrets
set -euo pipefail
DIR="${1:-/www/wwwroot/vps/server-ops/secrets}"
APP_UID="${APP_UID:-10013}"
umask 077
mkdir -p "$DIR"
chmod 700 "$DIR"
gen() { # 文件 生成命令
  if [ -s "$DIR/$1" ]; then echo "保留已有 $1"; else eval "$2" > "$DIR/$1"; echo "已生成 $1"; fi
  chown "$APP_UID:$APP_UID" "$DIR/$1"; chmod 600 "$DIR/$1"
}
gen master_key 'openssl rand -base64 32'
gen backup_key 'openssl rand -base64 32'
gen initial_admin_password 'openssl rand -base64 18 | tr -d "/+=" | cut -c1-16'
[ -f "$DIR/komari_api_key" ] && { chown "$APP_UID:$APP_UID" "$DIR/komari_api_key"; chmod 600 "$DIR/komari_api_key"; }
echo "完成。初始管理员密码文件：$DIR/initial_admin_password（首次登录后强制修改；之后可删除该文件）"
echo "务必将 master_key 与 backup_key 另行离线备份：丢失后加密数据与备份无法恢复。"
