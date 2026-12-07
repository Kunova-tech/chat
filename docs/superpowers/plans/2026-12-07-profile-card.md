# 资料卡一页看全 Implementation Plan

**Goal:** 资料卡一页放下：头像、名字、状态、「职位 · 部门」、邮箱、电话，下面「发消息」「语音通话」「关闭」；管理员改部门职位（也能改电话），员工自己改电话。

**Architecture:** identity 模块的 `users` 加三列；查人的接口（conversation 的 `PeopleController`、identity 的 `DirectoryController`）多给三个字段；
`PATCH /api/me` 能改电话；管理员新接口 `PUT /api/admin/employees/{id}/profile` 一次改三项。改了以后照旧推 `user.updated` / `me.updated`（多带三个字段）。
前端 `PersonCard` 重排、`ProfilePage` 加电话、`admin/EmployeesTab` 加「编辑资料」弹窗。

**Spec:** `docs/superpowers/specs/2026-12-07-profile-card-design.md`

## Global Constraints

- 新脚本 `V27__profile_fields.sql`（origin/main 最大是 V26，已确认）：`users.department varchar(64)`、`job_title varchar(64)`、`phone varchar(32)`，都可空。
- 长度：部门、职位 ≤ 64 字（去掉前后空格，不能有控制字符），电话 ≤ 32 字符、只允许数字、空格和 `+ - ( )`。空白当清空（存 null）。
- 设计里写的是 `PATCH /api/admin/users/{id}`，现在管理员改人的接口都在 `/api/admin/employees/{id}` 下面，`PATCH` 已经是改名（名字必填），
  所以另开 `PUT /api/admin/employees/{id}/profile`，三个字段一起交（不填 = 清空），不是管理员照旧 404（`AdminGate`，和别的管理接口一样）。
  记一条操作记录 `edit_profile`。
- `PATCH /api/me` 多一个可选 `phone`：不传不改，传空字符串是清空。部门、职位自己不能改（传了也不管）。
- 「语音通话」：设计说通话不可用时不显示，但前端事先不知道服务器开没开通（只有发起时才回 503），所以照常显示；
  点了发不起来（地址不安全、没开通）就留在资料卡上说原因，成功才关卡、跳到私聊。自己、停用的人没有这个按钮。
- 停用的人：查人接口不给电话（`phone: null`），部门职位照旧给。
- 推送：`ProfileChanged` 加 `detailsChanged`；为真时和改名一样给在线同事推 `user.updated`。`user.updated`、`me.updated` 的 data 多带 `department`、`jobTitle`、`phone`。
- 模块边界：conversation 只经 identity 根包的 `UserSummary` 拿三个字段。
- 改接口、事件同提交改 `docs/api/openapi.yaml`、`docs/events.md`；CHANGELOG「未发布」记一条。
- 前端：不写分号、单引号、一行 120–130 字；不跑 prettier；zh / en 都加；注释中文大白话。

## Task 1: 后端

**Files:** `V27__profile_fields.sql`；identity：`UserRow`、`UserRepository`（列、`updatePhone`、`updateProfile`）、`UserSummary`、`JdbcUserDirectory`、`Dtos`（`Me`、`UpdateMeRequest`）、
`AccountService`、`AdminDtos`（`Employee`、`ProfileRequest`）、`AdminService.editProfile`、`AdminController`、`UserEvents.ProfileChanged`、
`DirectoryController`；conversation `PeopleController`；realtime `ProfilePusher`；openapi、events.md。

- [ ] 测试（`identity/ProfileFieldsTests.java`）：员工改自己电话、清空、格式不对 400、太长 400；传 department 被忽略；
  管理员改三项、员工列表看得到；不是管理员 404；部门 65 字 400；查人接口返回三项；停用的人不给电话；`user.updated` 推给同事带部门。
- [ ] 实现 → `./gradlew test` 全过（含 `ModularityTests`）。

## Task 2: 前端

**Files:** `api/types.ts`（`Person`、`Me`、`Employee`、事件）、`api/account.ts`（`phone`）、`api/admin.ts`（`useEditEmployeeProfile`）、`chat/realtime.ts`（`user.updated` 带三项）、
`chat/PersonCard.tsx`、`profile/ProfilePage.tsx`（显示部门、职位，改电话）、`admin/EmployeesTab.tsx`（「编辑资料」弹窗）、`i18n/zh.ts`、`en.ts`、`styles/chat.css`、CHANGELOG。

- [ ] 测试（`chat/PersonCard.test.tsx`、`admin/EmployeesTab` 现有测试旁加）：都有时显示「职位 · 部门」、邮箱、电话（`tel:` 链接）；都没有时不显示那几行；
  只有部门时只显示部门；停用的人没有电话和按钮；自己没有「发消息」「语音通话」；语音通话按钮先开私聊再发起通话；管理员编辑弹窗提交三项；个人资料改电话、格式不对时提示。
- [ ] 实现 → `npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` 全过。

## Task 3: e2e + 截图

- [ ] `frontend/e2e/profile-card.spec.ts`：管理员用接口给 B 填部门职位；B 在个人资料填电话；A 打开和 B 的私聊、点标题，看到「职位 · 部门」和电话；
  `E2E_SHOTS` 时截电脑和手机两张，自己看一遍没滚动条、没重叠。
- [ ] 用 `chat_pins` 库、后端 8082、Vite 5174 跑。
