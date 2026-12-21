#!/usr/bin/env bash
# 从加密备份恢复：sudo bash scripts/restore.sh /www/wwwroot/vps/server-ops/backups/<文件>.tar.gz.enc
# 会先停止应用、把当前 data 目录改名保留，再解密解包到 data 目录。
set -euo pipefail
cd "$(dirname "$0")/.."
FILE="$(readlink -f "$1")"
[ -f "$FILE" ] || { echo "备份文件不存在: $1"; exit 1; }
if [ -f "$FILE.sha256" ]; then (cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256"); fi
ROOT="$(pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
docker compose stop app
docker run --rm --user 10013:10013 -v "$FILE:/in.enc:ro" -v "$ROOT/secrets/backup_key:/run/secrets/backup_key:ro" -v "$TMP:/out" \
  --entrypoint node "server-ops-center:${APP_VERSION:-1.0.0}" tools/decrypt-backup.mjs /in.enc /out/backup.tar.gz
mv "$ROOT/data" "$ROOT/data.before-restore-$(date +%Y%m%d%H%M%S)"
mkdir -p "$ROOT/data" && tar -xzf "$TMP/backup.tar.gz" -C "$ROOT/data" && chown -R 10013:10013 "$ROOT/data"
docker compose start app
echo "恢复完成。原数据目录已保留为 data.before-restore-*，确认无误后可自行删除。"
