#!/usr/bin/env bash
# 按部署目录 .env 中的 APP_VERSION 与 BASE_PATH 构建镜像，保证前端与服务端入口一致。
# 用法：sudo bash build-image.sh <部署目录> [镜像标签，默认取 APP_VERSION]
set -euo pipefail
ROOT="${1:?用法：build-image.sh <部署目录> [镜像标签]}"
SRC="$(cd "$(dirname "$0")/../.." && pwd)"
get() { sed -n "s/^$1=//p" "$ROOT/.env" | tail -1 | tr -d "\"'\r"; }
BASE_PATH="$(get BASE_PATH)"
TAG="${2:-$(get APP_VERSION)}"
[[ "$BASE_PATH" =~ ^(/[A-Za-z0-9_-]+)+$ ]] || { echo "$ROOT/.env 缺少有效的 BASE_PATH" >&2; exit 1; }
[ -n "$TAG" ] || { echo "$ROOT/.env 缺少 APP_VERSION" >&2; exit 1; }
docker build --build-arg BASE_PATH="$BASE_PATH" -t "server-ops-center:$TAG" "$SRC"
