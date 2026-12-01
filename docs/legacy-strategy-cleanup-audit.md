# 44.8.9 旧策略字段依赖排查与清理准备

审计日期：2026-12-02（北京时间）。范围：tradego2 数据库、TradeGo2 的 dev/tradego2 分支。仅只读数据库检查；不删除字段、不修改数据、不停用兼容触发器，不改 main。

## 现场结果

- public.trades 共 2 条（含回收站），strategy_id 非空 0 条；旧策略缺少对应关联 0 条；回收站旧策略非空 0 条；多策略交易 0 条。
- public.trade_strategies 共 0 条，归属错误或孤立关联 0 条。现有数据不需要补迁，但空样本不能替代多策略回归测试。
- 旧列为 nullable uuid，目录依赖：trades_strategy_fk、trades_user_strategy_idx、trades_sync_legacy_strategy。
- tradego_private.sync_legacy_trade_strategy() 将旧客户端写入同步到关联表；遇到新版多策略或旧关联已变更会拒绝覆盖。保留至旧客户端退出。
- public.save_trade_with_strategies 存在四参数和五参数两个重载；二者读写关联表，不直接读写旧列。四参数由目前前端调用；五参数还验证预期策略列表。不得因清理旧列删除新版 RPC、关联表的 strategy_id、guard、bump_parent 或其外键/RLS。
- 检查的视图、物化视图及 RLS 表达式未发现 strategy_id 引用。Edge Functions 列表为空。
- 私有 guard 与 bump_parent 仍需保留：用户归属、活跃周期、回收站、停用策略、交易版本控制。
- Supabase 迁移列表已有 20261201165208、20261201165616、20261201170124、20261201170452、20261201170720、20261201170953、20261201171100 七条策略相关记录；GitHub 分支比较只显示基线及两条更早的迁移文件。需先取得真实迁移内容并补齐仓库，验证从基线重放，不可假定基线等于现场。

## 前端依赖

| 位置 | 结果 |
| --- | --- |
| web/src/data.js readWorkspace | 通过 trade_strategies(strategy_id) 生成 strategy_ids，仍以 * 读取 trades，建议改为明确字段清单 |
| web/src/analytics.js strategyIdsOf | strategy_ids 缺失时读取 trade.strategy_id；必须先验证新数据契约，再移除兜底 |
| web/src/app.js | 策略多选、筛选、编辑依赖 strategyIdsOf 或 strategy_ids；不直接引用旧列 |
| web/src/reports.js、pdf-report.js | 通过策略辅助函数间接继承旧兜底 |
| web/src/data.js writeTradeWithStrategies | 四参数 RPC；策略关联原子保存 |
| web/src/data.js writeQueuedTrade | 新队列 strategyIds 数组走 RPC；旧队列走 trades.insert({...entry.payload})，可能携带历史字段，必须兼容迁移或显式报错保留队列 |
| web/src/offline.js | 快照不含交易历史；已保存的正式交易队列可以跨版本存在 |
| web/tests/offline-browser.mjs | 模拟直接 INSERT，尚需覆盖 RPC 新路径、旧队列转换和重复提交 |
| supabase/migrations/20261201143500_tradego2_baseline.sql | 旧列、外键、索引属于历史基线；不要改写已发布基线 |

## 删除前验收门槛（全部通过才允许独立迁移）

1. 对照真实迁移历史补齐版本控制；明确四/五参数 RPC 兼容期限，验证 RLS、版本冲突和跨用户隔离。
2. 移除 analytics 的单策略兜底、明确读取字段；验证新增/编辑/无策略/多策略/停用历史策略/回收站恢复/封存周期、策略筛选及 CSV、Excel、JSON、PDF 输出。
3. 将旧离线队列 payload.strategy_id 映射为 strategyIds，仅在无明确数组时使用旧值；已存在数组优先（包括空数组）。剔除旧字段后走原子 RPC，保留交易 UUID；冲突、非法或失败时保留队列，禁止静默丢失策略或重复写入。不得清空本地存储。
4. 增加浏览器测试：旧队列有/无策略、两个及以上策略、响应丢失去重、重复同步、策略停用冲突；实际安卓和苹果设备升级 PWA，核实旧壳和所有待同步记录已处置。无证据确认旧客户端退出前保留桥接机制。
5. 复查数据库依赖与历史关联，保存受控备份并在测试环境验证恢复；保护已封存/回收站交易。非空旧值和关联缺失需人工区分新版主动取消与真正漏迁，不可盲目回填。
6. 独立受控事务中按顺序处理旧触发器、旧兼容函数、旧外键/索引及旧列；采用 RESTRICT，禁止 CASCADE；实际执行前复查并锁定变更窗口。保留多策略关联表、权限和新版 RPC。回滚须使用备份恢复精确的旧值和桥接定义，不能任取一个策略重建。迁移后再次执行全量验收。

## 可重复运行的只读检查

```sql
SELECT count(*) AS total_trades,
 count(*) FILTER (WHERE t.strategy_id IS NOT NULL) AS legacy_nonnull,
 count(*) FILTER (WHERE t.strategy_id IS NOT NULL AND NOT EXISTS (
 SELECT 1 FROM public.trade_strategies a WHERE a.trade_id=t.id
 AND a.strategy_id=t.strategy_id AND a.user_id=t.user_id)) AS missing_links
FROM public.trades t;

SELECT count(*) AS links,
 count(*) FILTER (WHERE t.id IS NULL OR s.id IS NULL
 OR a.user_id IS DISTINCT FROM t.user_id
 OR a.user_id IS DISTINCT FROM s.user_id) AS invalid_links
FROM public.trade_strategies a
LEFT JOIN public.trades t ON a.trade_id=t.id
LEFT JOIN public.strategies s ON a.strategy_id=s.id;

SELECT pg_describe_object(d.classid,d.objid,d.objsubid) AS dependent,d.deptype
FROM pg_depend d
JOIN pg_attribute a ON a.attrelid=d.refobjid AND a.attnum=d.refobjsubid
WHERE d.refclassid='pg_class'::regclass
AND d.refobjid='public.trades'::regclass AND a.attname='strategy_id';
```

结论：排查完成，清理准备方案已形成；兼容性门槛尚未全部满足，禁止执行 DROP COLUMN。本轮无数据库变更、无前端运行代码变更、未执行真实设备或 CI 回归测试。下一步是同步缺失迁移并实施客户端去依赖及兼容测试。
