# ADR-0012：数据库结构只通过 Flyway 迁移脚本修改

- 状态：已接受
- 日期：2026-12-03

## 决定

表结构的任何变化都写成 backend/src/main/resources/db/migration/V{n}__描述.sql。（原来写的 Hibernate validate 已由 ADR-0014 取代：不用 JPA。）已发布的脚本不再修改。

## 原因

每个环境（本地、CI、staging、正式）的表结构完全一样，改动可追溯、可审查。

## 代价和放弃的方案

改表要多写一个 SQL 文件。
