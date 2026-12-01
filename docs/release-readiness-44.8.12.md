# 44.8.12 发布前验收及密码重置
日期：2026-12-02（北京时间）。仅 dev/tradego2。
- 实际 Supabase schema_migrations 九条记录与仓库逐条比对，SQL 内容除末尾空白完全一致；另有一条基线。不得在现有库重放基线。完整隔离 Supabase 重放仍待执行。
- 46708009005 查询时 npm ci、离线单测、构建、PWA 检查已通过；浏览器/部署仍运行中。此提交会触发新 CI，可能取消旧运行。
- 密码重置：提前识别回调意图，等待 SDK PASSWORD_RECOVERY，禁止普通缓存会话直接进入密码更新；无效/过期链接展示重新发送入口；新密码二次确认，更新后明确提示并退出临时会话。保留原有 redirectTo 路径，不擅自增加未配置的重定向地址。新增 Chromium 模拟接口回归测试。
- Supabase Auth URL Configuration 仍需核对 Site URL 和 Redirect URLs：新版预览 https://xafywzxy123.github.io/TradeGo2/ （以实际部署地址为准），不得误配旧 TradeGo；密码重置邮件模板应保留 ConfirmationURL。当前连接器无 Auth 配置读取/修改接口，未修改托管配置，未确认真实邮件回调；没有读取用户密码。
- 新代码尚待 CI；真实邮件、真实 PDF 存储、空库重放、真实设备 PWA 升级仍为发布门槛。旧 strategy_id 及桥接保持不变。未修改数据库业务数据、正式 main 或旧版项目。
