# 44.8.24 真实双端及 sessions 正式清理
2026-12-02 北京时间。仅新版 TradeGo2/dev/tradego2。
- CI 46863189519 全部成功：13 份 SQL 完整重放、所有回归、删除演练、真实隔离 Auth/Storage 双账户图片上传/下载/隔离/限制/删除、PDF 字节覆盖、独立 PostgREST 会话同步和冲突、local signout。
- 用户确认安卓手机和平板均最新，交易和统计一致，均无待同步交易；仅确认读取一致，不将实机编辑/断网录入或其他 OS 声称为已验证。
- 正式 tradego2：1 个 Auth 用户、1 条设置（无自定义时段），sessions 仅默认依赖，无业务函数引用。应用迁移 20261202105238_remove_retired_trading_sessions：锁定表、默认值和函数依赖检查、DROP RESTRICT、PostgREST schema reload；未使用 CASCADE。复查 sessions 不存在，设置 1、交易 3、周期 2、PDF 1。实际登记 SQL 原样提交仓库。
- 更新安全和废弃字段门槛；将已通过的旧 sessions 删除演练保留为历史测试，不再在删除后的数据库重复执行，改为真实注册和设置 RLS 回归，夹具回滚。新增 migration 的完整 CI 尚待验收。
- trade_limit 仍有一个封存周期历史非空值，活跃非空 0；旧 strategy_id 非空 0，但桥接触发器及旧 RPC 兼容需独立演练与修改；暂保留两者，避免破坏历史数据/旧接口。仍需逐步清理，不宣称全部字段已删除。
- 回滚如需恢复，仅独立迁移重建 sessions JSONB NOT NULL 原默认值（所有旧值经校验一致），无需应用备份。安全顾问仍一条预期 INFO 与一条泄露密码保护 WARN；未开启付费功能或改变密码。
- 未修改旧版 TradeGo、main、真实交易记录或云端 PDF。未执行真实托管双账户文件访问；隔离真实 API 测试已通过。
