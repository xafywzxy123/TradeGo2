# 44.8.19 数据库迁移与安全审计
2026-12-02（北京时间）；范围仅 TradeGo2/dev/tradego2 与新版 tradego2。
- 12 条实际 migration 历史逐条比对仓库内容（末尾空白除外）全部一致，额外基线 20261201143500；禁止在现有库重放。最新前端 CI 46858824362 与 Pages 成功；真实 Android PDF 保存/覆盖已确认。
- 13 张 public 业务表均 RLS enabled、匿名无表级 SELECT/INSERT/UPDATE/DELETE、authenticated 无 TRUNCATE。私有 SECURITY DEFINER 函数均固定 search_path，anon 无 EXECUTE；两条周期业务私有 RPC 保留授权。公开 SECURITY DEFINER 函数无客户端执行权限。私有初始化表无客户端策略符合设计。
- 安全顾问：INFO 私有 mistake_tag_initializations 无策略（预期）；WARN 泄露密码保护未开启，连接器无 Auth 配置写接口；不得擅改用户密码或升级套餐。
- 图片桶私有 5 MiB、JPEG/PNG/WebP；报告桶私有 50 MiB、PDF only。
- 已取消的 import_batches、import_batch_id、import_hash、草稿/备份表未发现；web/src 无时段/上限/导入/备份/草稿/CSV/XLSX 引用。旧 strategy_id 仍在离线规范化和 DB 兼容层，新关联表的 strategy_id 是正常字段，不能删除。
- 当前 3 笔交易（含回收站），旧 strategy_id 非空 0，遗漏关联 0；目录依赖外键、索引、兼容触发器。2 个周期中 1 个历史非空 trade_limit，活跃非空 0；新建周期和保护函数依赖旧列。user_settings 1 条 sessions 非空且与旧默认一致，没有自定义值；仅目录默认值依赖，函数扫描未发现引用。
- 新增只读 release-security-gates.sql，在实际新版库执行。新增独立 GitHub Actions 工作流：固定 Supabase CLI 3.5.0，runner 临时目录初始化 PG17 完整本地 Supabase，psql 按顺序从基线重放所有仓库迁移、运行安全门槛和既有 SQL 夹具；不使用远程连接或密钥、不创建付费云分支、不触发前端部署。CLI 版本来自公开 release；尚待本次 CI 实际结果，不能视为已重放成功。
- 尚不 DROP：旧客户端版本/离线队列确认、隔离重放与回归通过、旧字段精确历史保留方案（非应用备份功能）是清理门槛。下一轮优先依据真实重放日志修复。真实双账户 Storage API、其他设备实机仍待验收。
