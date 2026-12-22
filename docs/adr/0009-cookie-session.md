# ADR-0009：登录用 HttpOnly Cookie 会话，会话存 Redis

- 状态：已接受
- 日期：2026-12-03

## 决定

Spring Security + Spring Session（Redis）。Cookie 设 HttpOnly、Secure、SameSite=Lax，30 天过期；CSRF 令牌放在 XSRF-TOKEN Cookie，前端回传到 X-XSRF-TOKEN 请求头。

**退出登录要服务器确认才算数**（2026-12-22）：Cookie 是 HttpOnly，页面自己删不掉。断网或服务器出错时前端先在 localStorage 记下
`chat:sign-out-pending`（`api/signOut.ts`）：之后不管刷新还是重开都当成没登录，登录页每 5 秒、以及重新联网时再退一次，成功才去掉记号。
正在登录时不发退出；登录成功后去掉记号，不会把刚登录的人退掉。挂断通话、取消推送这些收尾出错或超过 5 秒都不耽误退出；推送没取消成的（断网），再退时先接着取消，
安卓的 token 为此也存在 localStorage（`chat:native-push-token`）。

## 原因

能随时让某台设备下线、改密码后踢掉其他设备；前端 JavaScript 碰不到登录凭证。

## 代价和放弃的方案

每个请求要查一次 Redis。放弃：JWT（无法即时作废，令牌泄露风险更大）。
