# 44.8.20 数据库完整重放修复与清理门槛
2026-12-02 北京时间，仅新版 TradeGo2/dev/tradego2。
- 46861432770 失败在 CLI 3.5.0 init 后读取 config.toml，尚未执行任何迁移。官方 CLI 3.4 起 init 默认 JSONC（https://supabase.com/changelog/supabase-cli-config-jsonc-default），使用官方 config convert --to toml（https://supabase.com/docs/guides/local-development/cli/config-formats），校验配置后启动 PG17。保留本地隔离、无远程密钥及空库检查。新 CI 结果待验证。
- 实际新版项目重新运行 release-security-gates.sql、trade-stop-history.sql、legacy-cleanup-data-gates.sql 均 PASS，移动止损夹具已回滚。将后两项纳入重放工作流。
- 新增仅隔离空库可执行的 sessions 删除演练：显式 CI 标志、空库检查、DROP RESTRICT、注册初始化及用户设置读取、事务 ROLLBACK 后验证列和测试账号。不是迁移，不在真实库运行。尚待 CI。
- sessions：真实现存一条默认值，无自定义；仍需旧设备兼容与演练通过。trade_limit：存在历史非空值，保留历史记录及函数参数兼容，不直接 DROP。trades.strategy_id：旧值 0，关联无缺失，但仍有外键、索引、触发器及旧客户端队列兼容；不能删除关联表的 strategy_id。所有清理须单独验收，不擅自重写历史。
- 安全顾问上一轮一项 INFO（私有内部表无客户端策略，预期）与一项 WARN（泄露密码检测未开启，需用户在 Auth 管理后台/套餐可用时处理），不能视为所有风险均清零。真实跨账户 Storage API 与其他实机仍待验收。
- 本轮不修改托管数据库结构、真实交易、旧版项目或 main；只提交独立数据库 CI、测试及文档。
