# ADR-0009：登录用 HttpOnly Cookie 会话，会话存 Redis

- 状态：已接受
- 日期：2026-12-03

## 决定

Spring Security + Spring Session（Redis）。Cookie 设 HttpOnly、Secure、SameSite=Lax，30 天过期；CSRF 令牌放在 XSRF-TOKEN Cookie，前端回传到 X-XSRF-TOKEN 请求头。

## 原因

能随时让某台设备下线、改密码后踢掉其他设备；前端 JavaScript 碰不到登录凭证。

## 代价和放弃的方案

每个请求要查一次 Redis。放弃：JWT（无法即时作废，令牌泄露风险更大）。
