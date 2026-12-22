# Server Ops Center（基于 EasyNode v3.8.5）
# 基础镜像固定版本与摘要；不含 guacd / watchtower；以非 root（专用 uid 10013，宿主机无对应用户）运行
ARG NODE_IMAGE=node:22.23.5-alpine3.24@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a

FROM ${NODE_IMAGE} AS builder_web
WORKDIR /build/web
COPY ./web/package.json ./
COPY yarn.lock ./
RUN yarn install --frozen-lockfile --network-timeout 300000
COPY ./web .
ARG BASE_PATH=/admin
RUN BASE_PATH="$BASE_PATH" yarn build

FROM ${NODE_IMAGE} AS builder_server
WORKDIR /build/server
COPY ./server/package.json ./
COPY yarn.lock ./
RUN yarn install --frozen-lockfile --production --network-timeout 300000 && yarn cache clean
COPY ./server .
RUN rm -rf app/static app/db/* app/logs/* test && mkdir -p app/static app/db app/logs app/socket/sftp-cache
COPY --from=builder_web /build/web/dist ./app/static

FROM ${NODE_IMAGE}
RUN apk add --no-cache tini
WORKDIR /easynode
COPY --from=builder_server --chown=10013:10013 /build/server .
COPY LICENSE ./LICENSE
ARG BASE_PATH=/admin
ENV NODE_ENV=production HOST=0.0.0.0 HTTP_PORT=8082 ENABLE_HTTPS=0 BASE_PATH=$BASE_PATH NODE_OPTIONS=--no-warnings=ExperimentalWarning
USER 10013:10013
EXPOSE 8082
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8082/healthz || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "index.js"]
