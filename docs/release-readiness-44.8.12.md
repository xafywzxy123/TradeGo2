# 44.8.12 发布前验收及密码重置
日期：2026-12-02（北京时间）。仅 dev/tradego2。
- 实际 Supabase schema_migrations 九条记录与仓库逐条比对，SQL 内容除末尾空白完全一致；另有一条基线。不得在现有库重放基线。完整隔离 Supabase 重放仍待执行。
- 46708009005 查询时 npm ci、离线单测、构建、PWA 检查已通过；浏览器/部署仍运行中。此提交会触发新 CI，可能取消旧运行。
- 密码重置：提前识别回调意图，等待 SDK PASSWORD_RECOVERY，禁止普通缓存会话直接进入密码更新；无效/过期链接展示重新发送入口；新密码二次确认，更新后明确提示并退出临时会话。保留原有 redirectTo 路径，不擅自增加未配置的重定向地址。新增 Chromium 模拟接口回归测试。
- Supabase Auth URL Configuration 仍需核对 Site URL 和 Redirect URLs：新版预览 https://xafywzxy123.github.io/TradeGo2/ （以实际部署地址为准），不得误配旧 TradeGo；密码重置邮件模板应保留 ConfirmationURL。当前连接器无 Auth 配置读取/修改接口，未修改托管配置，未确认真实邮件回调；没有读取用户密码。
- 新代码尚待 CI；真实邮件、真实 PDF 存储、空库重放、真实设备 PWA 升级仍为发布门槛。旧 strategy_id 及桥接保持不变。未修改数据库业务数据、正式 main 或旧版项目。

## 44.8.13 账户专项验收记录
- 从已成功的 Pages 部署日志（46704893378）确认新版地址 https://xafywzxy123.github.io/TradeGo2/ 。
- 最新 46709075056 查询时 npm ci、离线单测、生产构建、PWA 检查通过，浏览器测试与最新部署尚未完成。为避免连续提交取消 CI，本轮仅追加文档。
- 真实数据库只读聚合：1 个账号，邮箱已确认，曾登录；不读取密码、令牌或个人邮箱地址，不改动账号。近24小时 auth_logs 有52条，12条匹配 recovery，未匹配 redirect 或 otp_expired 文本，不能据此判断重定向配置正确。
- 现有连接器不提供 Auth URL Configuration 或邮件模板读取/修改功能。必须人工核对新版项目 https://supabase.com/dashboard/project/bdzujkqrlfaafpqapwbo/auth/url-configuration ：Site URL 和允许的 Redirect URL 应与实际新版地址一致（保留末尾斜杠、大小写）；不使用通配符，不修改旧项目，不删除其他合法地址。Reset Password 模板检查链接使用 {{ .ConfirmationURL }}。待 CI 成功发布后，用新申请的邮件验证密码重置及新密码登录。不可复用已过期或已消费的链接，不共享邮件令牌。
- 本轮未发现已完成的 CI 失败项，不改运行代码、Auth 配置、数据库或 main。真实邮件验收仍为发布阻塞项。

### 44.8.13 真实用户验收补记（2026-12-02 北京时间）
- 用户提供新版 Supabase URL Configuration 截图，Site URL 与 Redirect URLs 均为 https://xafywzxy123.github.io/TradeGo2/ 。
- 用户确认收到并打开新的密码重置邮件，出现新密码与确认新密码输入框，成功修改密码，随后使用新密码重新登录。属于真实用户操作确认，未采集密码或令牌。
- GitHub Actions 46709075056：build 与 Publish TradeGo 2.0 preview 两个 job 全部 success，包括浏览器测试及发布后 shell 验证。
- 44.8.13 密码重置专项验收通过。真实 PDF Storage 文件覆盖、完整隔离数据库迁移重放、多端实机等仍待发布前验收。旧版项目、数据库结构、业务数据和 main 未修改。
