# 运维手册

## 第一次搭服务器

1. VPS 加固：建普通用户并加入 docker 组；`/etc/ssh/sshd_config` 里关掉密码登录和 root 登录；
   `ufw allow 22,80,443/tcp && ufw allow 443/udp && ufw enable`；装 `unattended-upgrades` 和 `fail2ban`。
2. 装 Docker 和 restic。
3. `git clone` 仓库到 `/opt/chat`，`cp deploy/.env.example deploy/.env`，填好后 `chmod 600 deploy/.env`。
   建上传文件目录并交给容器里的用户：`mkdir -p /opt/chat/data/files && sudo chown 10001:10001 /opt/chat/data/files`。
4. 域名 A 记录指向 VPS。
5. `cd /opt/chat/deploy && docker compose -f compose.prod.yml --env-file .env up -d`。Caddy 会自动申请证书。
6. `restic init` 初始化备份仓库（另一台服务器或 S3 兼容存储，不能是这台 VPS 本身），crontab 加上 `deploy/backup/backup.sh`。
7. 留意硬盘：上传的文件存在这台 VPS 上，用到 70% 时考虑扩容或把文件存储切到对象存储（ADR-0008）。
8. UptimeRobot 监控 `https://<域名>/actuator/health`。

## 发布

- 合并到 main → GitHub Actions 自动部署 staging。
- 在 staging 验收后打标签：`git tag v0.2.0 && git push origin v0.2.0` → 自动部署正式环境。

## 回滚

重新部署上一个标签：在 Actions 里重跑那个标签的 Deploy，或在 VPS 上把 `.env` 的 `APP_TAG` 改回去再 `docker compose ... up -d`。
注意：Flyway 只往前走，回滚代码前确认新版本没有不兼容的表结构改动。

## 恢复备份

`deploy/backup/restore.sh [快照]`。每月在 staging 演练一次并记录用时。

## 发布桌面版新版本

1. 改 `desktop/package.json` 的 version。
2. `npm run dist`（需要代码签名证书）。
3. 把 `dist/` 里的安装包和 `latest.yml` 上传到 `publish.url` 指向的位置；已安装的客户端会自动更新。
