# 44.8.21 隔离重放事务修复
2026-12-02 北京时间。仅 TradeGo2/dev/tradego2。
- CI 46861936923：CLI 3.5.0 JSONC 转 TOML、配置校验、PG17 本地隔离栈、基线、前六条正式迁移及停止栈均成功。
- 第七条正式迁移 20261201170720_bridge_legacy_strategy_writes.sql 在第二行 LOCK TABLE 报错：LOCK TABLE can only be used in transaction blocks。此前 SET LOCAL 警告也证明执行器事务边界缺失。
- 审查全部 13 份 SQL：只有基线包含顶层显式 BEGIN/COMMIT；其余 12 份均无顶层事务。修复 runner：基线保持原事务，正式迁移每份使用 psql --single-transaction 与 ON_ERROR_STOP，不修改历史 SQL，不移除表锁或放宽约束。
- 本次失败仅影响一次性 CI 数据库，未触及托管库。新的完整重放及删除演练待实际 CI；禁止据此删除 sessions、trade_limit、trades.strategy_id。旧客户端确认、历史值保护仍为必要条件。
