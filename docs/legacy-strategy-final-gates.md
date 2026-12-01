# 44.8.11.4 策略清理门槛与 PDF 真实接口验收准备

日期：2026-12-02 北京时间。仅新版 TradeGo2/dev/tradego2、tradego2 项目。

## 结果
- c9f59cc 对应运行 46708009005：npm ci、离线单元测试、生产构建、PWA 检查已通过；浏览器测试及 Pages 发布查询时未完成。上一轮 46707605395 因新提交取消，不能视为通过或失败。
- 实际数据库：2 笔交易，旧 strategy_id 非空 0，遗漏关联 0，回收站旧值 0；关联表 0 行，错误关联 0。空样本不能证明多策略正确。
- 运行 supabase/tests/trade-strategy-regression.sql 返回 PASS：原子新增编辑、停用历史策略保留、版本冲突、RLS、回收站恢复、旧桥接、封存和夹具回滚全部通过。
- 旧列目录依赖仅发现外键 trades_strategy_fk、索引 trades_user_strategy_idx、触发器 trades_sync_legacy_strategy；旧写入桥接函数仍直接访问旧列。
- 现行前端显式读取 trades 字段，不包含旧列。统计使用 strategy_ids；离线边界仍兼容 payload.strategy_id，此兼容必须保留。
- 已补齐七条策略迁移，尚未从空白数据库完整重放。

## PDF API 验收
私有桶已启用 RLS，上一轮实际 SQL 元数据覆盖/跨账户权限测试通过。新增 supabase/tests/report-storage-api.mjs，使用两个专用临时账号和服务端清理凭证，限制新版项目，通过随机路径上传两份不同内容的 PDF，逐字节比较下载结果、验证同路径只留一个对象以及跨账户和匿名隔离；finally 通过管理 API 清理测试对象。报告桶没有普通用户 DELETE 策略，故不临时放宽权限。不要提交凭证，也不要使用用户真实账号。依赖由 web/package-lock.json 提供。仅在可信服务器环境执行：先在 web 运行 npm ci，设置 TRADEGO_URL、TRADEGO_KEY、TRADEGO_FIXTURES、TRADEGO_TEST_ADMIN_KEY，再运行 node supabase/tests/report-storage-api.mjs。当前容器 DNS 无法解析 Supabase/GitHub，未执行真实 HTTP 文件测试，脚本也未声称通过。

## 删除前及回滚准备
新增只读 supabase/tests/legacy-strategy-preflight.sql。删除前必须完成最新 CI、真实安卓/苹果 PWA 旧版本升级和离线待同步记录确认、空库迁移重放。保存完整受控数据库备份及旧列每笔精确值、外键/索引/触发器定义、桥接函数定义与权限；恢复须在隔离环境演练，不可任取一个策略作为旧值。检查历史封存/回收站数据。后续独立事务获取必要锁、再次运行 preflight；先移除旧触发器再移除旧函数与旧列专属约束索引，最后用 RESTRICT 移除旧列。不得使用 CASCADE，不得删除关联表 strategy_id、其 RLS 或新版 RPC。失败即回滚事务；已提交后需用经验证的备份与准确旧值恢复，避免旧客户端覆盖新版多策略。
本轮不编制可自动执行的 DROP 迁移，不修改数据库结构/真实业务数据/旧版 TradeGo/main。仅新增测试和文档，不触发或取消正在运行的 web CI。
