# 44.8.14 正式发布前全功能验收
日期：2026-12-02 北京时间。仅 dev/tradego2 / tradego2。
- 已重新执行 trading-cycles、cash-transactions、mistake-tags、review-settings、trade-image-metadata、storage-policies、report-storage、trade-strategy-regression 八组真实数据库回归；全部 PASS，夹具回滚。
- 上一轮 46709075056 build、浏览器及 Pages 发布通过；真实密码重置通过。
- 最新用户决策：取消自动/手动备份、恢复、CSV/XLSX/JSON 交易导出和草稿箱，保留 PDF 和云同步。
- 新增独立盈亏比（均盈/均亏，任一侧无样本显示无数据），与 PF 区分；概览及统计页展示。新增品种独立统计，PDF 增加均盈/均亏、盈亏比、期望值、保本数、单周期资金、品种独立统计、逐笔价格风险和不含资金流水的累计净盈亏曲线。缺少平仓时间的交易仍计入总计，分组统计不虚构交易时间；曲线按创建时间代替缺失平仓时间并标注。跨周期报告不虚构统一初始/结束资金。新增单元与 PDF 浏览器断言。新 CI 尚未验证。
- 保留旧 strategy_id 桥接、sessions、trade_limit 等历史字段，未执行破坏性迁移。
- 剩余：交易详情更多选填字段和复盘状态、PDF 预览分享及错误分析、真实 Storage 文件覆盖、隔离空库完整迁移重放、实际多端 PWA 验收与旧客户端退出确认。不得在未验收前正式发布。
