# 44.8.21 隔离重放事务修复
2026-12-02 北京时间。仅 TradeGo2/dev/tradego2。
- CI 46861936923：CLI 3.5.0 JSONC 转 TOML、配置校验、PG17 本地隔离栈、基线、前六条正式迁移及停止栈均成功。
- 第七条正式迁移 20261201170720_bridge_legacy_strategy_writes.sql 在第二行 LOCK TABLE 报错：LOCK TABLE can only be used in transaction blocks。此前 SET LOCAL 警告也证明执行器事务边界缺失。
- 审查全部 13 份 SQL：只有基线包含顶层显式 BEGIN/COMMIT；其余 12 份均无顶层事务。修复 runner：基线保持原事务，正式迁移每份使用 psql --single-transaction 与 ON_ERROR_STOP，不修改历史 SQL，不移除表锁或放宽约束。
- 本次失败仅影响一次性 CI 数据库，未触及托管库。新的完整重放及删除演练待实际 CI；禁止据此删除 sessions、trade_limit、trades.strategy_id。旧客户端确认、历史值保护仍为必要条件。

## 44.8.22 完整隔离重放验收（2026-12-02 北京时间）
- Actions 46862429959（c717db2）replay job 143394923470 全部成功：PG17 全栈启动、1 份基线及 12 条正式迁移逐份重放、13 个 SQL 测试脚本（其中包含只读旧策略预检）、sessions 独立删除/注册初始化/读取/事务回滚演练、临时栈清理。日志最终 PASS: isolated full Supabase migration replay and SQL regression。无远程凭证、未在托管库重放。
- 同轮真实 tradego2 重跑 release-security-gates、legacy-cleanup-data-gates、trade-strategy-regression、trading-cycles、trade-review-fields、trade-stop-history 全部 PASS，测试夹具回滚。
- 通过完整重放门槛，但未得到安卓手机/平板各端最新版本、待同步队列清空及旧客户端退出确认。sessions 可作为首个清理候选（默认值无业务意义，隔离删除演练通过），正式删除仍需确认客户端兼容并完成独立迁移与回归。trade_limit 仍有封存历史非空，trades.strategy_id 仍有旧写入桥接；不删除或篡改历史值，不删 trade_strategies.strategy_id。兼容字段保留不影响新版功能，不能因此宣称全部物理清理完成。
- 正式发布前仍需真实双账户 Storage API、安卓双设备同步及其他平台实机确认；Auth 泄露密码检测未开启仍待处理。仅文档提交，不触发数据库或前端部署，不改真实交易、数据库结构、main 或旧版 TradeGo。
