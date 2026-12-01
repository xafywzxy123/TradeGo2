# TradeGo 2.0 开发记录 · 2026-12-01（北京时间）

## 44.7.5.6.6 预设错误标签
已在 tradego2 执行。新用户自动初始化 20 个预设标签。重复调用不新增，改名、停用及版本号保留，初始化记录保持原样。测试夹具已回滚并验证清理。

## 交易标签和封存
已用两个临时用户及 authenticated 角色执行。本人可关联和移除活跃周期标签。拒绝关联停用标签或其他用户的标签；其他用户无法读取或删除关联。回收站交易拒绝解绑；封存周期拒绝添加和解绑。期初 100 USD、净盈亏 5 USD 的周期封存余额为 105 USD。测试夹具已回滚并验证清理。

## 数据库和仓库
公开 schema 的 12 张业务表启用 RLS；anon 无表级 SELECT；authenticated 无表级 TRUNCATE。trade-images 为私有桶。仍有 sessions 和 trade_limit 字段，需要核对数据和依赖；create_trading_cycle 已拒绝非空笔数上限。Supabase 迁移列表为空，现存结构需要形成可复现基线。本轮无结构变更。
已创建独立开发分支 `dev/tradego2`。下一步为补齐数据库基线及其余安全验收。

回归测试见 `supabase/tests/mistake-tags.sql`。执行需要能创建临时 Auth 用户并切换至 authenticated 的数据库角色。测试通过子事务回滚。
