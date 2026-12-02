# 44.8.25 remaining legacy removal rehearsal
2026-12-02 北京时间，仅 TradeGo2/dev/tradego2。CI 46865772116 全部成功：14 份 SQL、sessions 正式删除后的注册、权限、全套回归和真实隔离接口。正式库第 13 条迁移 20261202105238 已登记。
- 当前依赖复核：trade_limit 仅 create_trading_cycle 插入列/值、guard_trading_cycle_mutations 固定字段比较及 trading_cycles_limit_check；保留 p_trade_limit 参数及拒绝非空逻辑，避免破坏既有 RPC 签名。旧 strategy_id 仅兼容触发器、函数、外键、索引；两个新版保存 RPC 操作 trade_strategies.strategy_id，不删除新版关系列。
- 新增 CI 隔离事务演练：空库前置检查；合成历史封存周期的上限 20 以精确 cycle_id/值保留在内部不可客户端访问的历史元数据表；更新函数并 DROP RESTRICT，验证历史资金及承接/封存。旧策略要求所有旧值为 NULL，否则停止；仅删除旧桥接和旧列，保留新版关联和 RPC，重跑多策略/周期/复盘/止损回归；最后 ROLLBACK 并核验列、触发器和数据恢复。仅演练，不是正式迁移，保留先前测试。新 CI 待验证，不声称已通过。内部历史元数据不是应用备份功能。
- Supabase 官方 Password security（https://supabase.com/docs/guides/auth/password-security）明确泄露密码保护需要 Pro 或更高套餐；连接器无 Auth 配置写接口。不得升级付费套餐或改用户密码。建议在新版项目 Auth Email provider 检查保护开关是否可用；如果套餐不支持，记录剩余风险，使用唯一高强度密码。不得声称 WARN 已消除。
- 真实双设备读取一致和队列为空由用户确认；其他 OS 实机、正式托管跨账户 Storage API 仍未验收，隔离真实 API 已通过。本轮不改真实库、不改交易、不改旧版/main。
