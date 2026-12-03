# ADR-0014：数据访问用 Spring JdbcClient 写 SQL，不用 JPA

- 状态：已接受
- 日期：2026-12-03
- 取代：ADR-0012 里「Hibernate 设为 ddl-auto: validate」这一句（表结构仍然只由 Flyway 修改）

## 决定

每个模块在自己的 `internal` 包里写 Repository 类，用 `JdbcClient` 执行明确的 SQL。
不用 JPA 实体、不用懒加载、不用自动生成的查询。

## 原因

- 聊天室最关键的写入（每个会话的 seq 自增、client_msg_id 去重、邀请链接次数）都要
  `UPDATE ... RETURNING`、`ON CONFLICT`、`FOR UPDATE` 这类 PostgreSQL 写法，
  用 SQL 直接写最清楚，接手的人不用猜 Hibernate 会发出什么语句。
- 没有实体缓存和脏检查，事务里的行为一眼能看懂。

## 代价和放弃的方案

- 要自己写行映射（每个 Repository 里几行）。
- 放弃 JPA：对 CRUD 很方便，但 seq、去重这类关键路径最后还是要写原生 SQL，两套混用更难维护。
