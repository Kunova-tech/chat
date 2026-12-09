# 构建前端，再把静态文件和 Caddyfile 打进 Caddy 镜像
FROM node:24-alpine AS build
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ .
# 「设置 → 关于」里显示的提交号：镜像里没有 .git，由 CI 传进来
ARG APP_COMMIT=
RUN APP_COMMIT=$APP_COMMIT npm run build

FROM caddy:2-alpine
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/dist /srv
