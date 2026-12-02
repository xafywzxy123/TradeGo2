# 44.8.26 remaining legacy columns removed
2026-12-02 北京时间；仅 TradeGo2/dev/tradego2 与新版 tradego2。
- CI 46866303770 完整成功，包括剩余字段删除/历史保留/回滚演练、删除后的周期/多策略/复盘/止损回归、隔离真实 Auth/Storage/独立会话。13 条正式迁移 SQL 在删除前与仓库逐条一致。
- 用户此前确认手机和平板最新、统计及记录一致、两端无待同步交易。正式迁移 20261202105933_remove_retired_cycle_limit_and_legacy_trade_strategy 已成功。锁定三张业务表，拒绝活跃周期非空上限/非空旧策略值/无效关联；精确保留历史上限至 tradego_private.retired_cycle_limits（内部元数据而非应用备份）；保留私有 schema、RLS、禁止客户端及 service_role 表级访问；保持周期 RPC 参数及拒绝非空逻辑，移除旧列依赖和旧桥接，DROP RESTRICT。正式迁移 SQL 原样提交。
- 实际结果：sessions、trade_limit、trades.strategy_id 均不存在；3 笔交易、2 周期、1 设置、1 PDF；历史上限 1 条，原值 20；trade_strategies.strategy_id 保留。没有变更现有交易行及封存周期内容。
- 正式迁移后的 CI 使用新版多策略回归、安全门槛及历史元数据检查。保留旧演练/预检为历史文件，不在已删除字段的数据库重新执行。新增正式迁移完整重放待 CI。真实数据库执行新版回归，见本轮验收。
- 安全顾问为 0 ERROR、1 WARN 泄露密码保护未开启（Pro+，不擅自升级）、2 INFO 私有无客户端策略表（预期，新增历史元数据表亦如此）。其他 OS 及托管双账户文件接口仍需实机/托管验证，隔离真实接口通过。
- 不改旧版 TradeGo 或 main，不清除浏览器数据。
