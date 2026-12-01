# 44.8.11.1 导出功能回归测试与最终部署验收

日期：2026-12-02（北京时间），dev/tradego2 分支。未修改 Supabase 业务数据、数据库结构、生产 main 或导出业务实现。

## 提交
- 082a2eff870416874027da6362e3acf20ed9e2bd：CI 如缺少 pdftotext 则安装 Poppler。
- d3bb1e58aa1234e2a705192cf31f06b4a91cc5bf：扩展 web/tests/offline-browser.mjs，从真实前端生成四种下载文件并解析验证。所有云端接口为 Playwright 模拟，不对真实数据库或 Storage 发起写入。

## 验收断言（待 CI 执行）
三笔有效交易：+25（双策略，其中一个停用）、+10（单策略）、-5（未分类），另有一笔 +999 的回收站交易。导出应只有 3 笔，净盈亏 30 USD；不得将策略分组重叠统计为整体盈亏。
- JSON：读取下载文件，验证数量、金额、USD、UTC+02:00、两策略名称、未分类、回收站排除及时间转换。
- CSV：读取实际文件，验证 BOM、表头加三条数据行、双策略及未分类名称、公式注入转义及回收站排除。
- XLSX：ExcelJS 重新读取实际工作簿，验证三条记录、金额数值及策略名。
- 日期范围：MT5 UTC+2 日期范围 JSON 导出检查。
- PDF：PDFDocument 解析实际下载文件并用 pdftotext 检查笔数、整体盈亏、策略名称、停用标记和回收站排除。
- 周期报告：模拟私有 Storage，断言两次上传同一对象路径及 x-upsert:true；第二次将净盈亏改为 31 USD，下载最新报告并核验更新结果。不是对真实 Storage 的验收，也未测试真实截图嵌入。

## 实际执行状态
旧运行 46703941258 的构建、离线浏览器测试等步骤已通过，但因新的提交触发工作流并发取消，最终运行结论 cancelled，不等于部署成功。
新运行 46704893378 在查询时 pending；尚无本轮导出测试通过的结果，也未确认 Pages 发布成功。本地容器无法解析 github.com，无法在本地克隆安装运行。不能声称四种文件实际测试已通过。
CI 完成后应检查 build、Test offline browser flow、Publish verified preview、Verify published shell。失败则查看具体 job logs 修复并重跑。
实际设备、实际 Supabase Storage PDF 覆盖、空白数据库重放仍待验收；继续保留旧 strategy_id 和兼容桥接。

## 44.8.11.2 验收更新（2026-12-02 北京时间）
运行 46704893378 已完成，build、离线浏览器、预览发布和 shell 验证均成功。分支之后仅增加本验收文档。此成功运行仍测试了已被最终产品决策取消的 CSV/XLSX/JSON 导出，不代表最终产品验收通过。现修正为仅 PDF（当前周期、全部周期、自定义日期），保留模拟覆盖验证；新测试待执行。真实 Storage 验收和旧 strategy_id 清理仍待完成。

## 44.8.11.3 依赖及存储检查（2026-12-02 北京时间）
- 46707605395 查询时仍在运行；npm ci、单元测试、生产构建、PWA 检查通过，浏览器与发布结果未确认。
- 移除 ExcelJS，按锁文件依赖图保留 80 个可达依赖包（含可选平台包），删除 193 个不可达锁文件包，未升级其他版本。待 npm ci、构建与浏览器回归验证。
- 真实 tradego2 数据库：trade-reports 为私有桶，RLS 已启用，文件上限 52428800 字节，只接受 application/pdf；authenticated SELECT/INSERT/UPDATE 策略均绑定本人目录。
- 执行 supabase/tests/report-storage.sql，返回 PASS: private report revision, isolation and fixture rollback。仅验证元数据及权限，测试事务已回滚。真实 PDF 文件通过 Storage API 上传、覆盖、下载仍未执行；无授权测试账号会话，不直接写生产用户文件。
- 不修改旧版 TradeGo、不修改生产 main、不修改 Supabase 业务数据或结构。
