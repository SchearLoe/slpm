# SLPM 全功能测试报告与问题记录

> 测试时间：2026-12-23（R3.4 轮）· 测试方式：API 冒烟 + Playwright 专项回归 + GUI 模拟操作（真实 Chromium）
> 测试账号：admin@slpm.local（system_admin）、chen_po@slpm.test（陈产品/PO）、wang_pm@slpm.test（王项目/PM）、li_dev@slpm.test（李开发/Dev）、zhao_qa@slpm.test（赵测试/QA）、liu_boss@slpm.test（刘总/高管），口令 Test1234（仅本地测试库）
> 范围：R3.4 客户门户全链路（分享链接生成/吊销/恢复、交付物开放、验收单在线确认姓名回传、token 降级页/权限矩阵）+ R3.4 专项 E2E

## 〇六、R3.4 轮（2026-12-23）验证记录

- API 冒烟 `r34-smoke.mjs` **44/44**：权限矩阵（PM 聚合 200、Dev/executive 403）、交付物上传 + 可见性（Dev 改 403）、token 32 位 hex、有效期 ≈7 天、快照最小披露（无成员/成本字段）、下载内容一致 + attachment 头、隐藏后下载 404、访问计数（viewCount≥2 + lastViewedAt）、吊销 → 公开 403「吊销」、恢复 + 改名 + 改永久、验收单全链路（pending → 确认 trim/时间/IP/备注 → 重复 409 → 空姓名 400 → 超长备注 400 → 不存在 404 → 管理端通知 → 作废 409 → 重开清空签署人）、清理（删除 + token 404 + purge）。
- E2E `r34.spec` **6/6（30.0s）**：世界准备（setupWorld 预清理 r34-* 残留 + exact 匹配防严格模式冲突）、门户所属项目选择器联动（园区门禁系统）、分享全链路、验收单全链路、交付物开放、token 降级页。
- GUI 模拟操作实测（ZCode 内嵌浏览器，黑盒，截图 `gui-test-screenshots/r34-t1~t6`，世界准备脚本 `r34-gui-prep.mjs`）：T0 liu_boss 空态基线 → T1 wang_pm 生成链接 + 复制（PowerShell 系统剪贴板取回完整地址 `/p/7cc58b51…`，兼证复制按钮）→ T2 吊销 → 客户端降级「分享链接已被吊销」→ 恢复 → 有效 → T3 新建验收单（交付物 chips「已选 1/20」→ 行「待确认」+ 关联交付物 + toast）→ T4 交付物开放开关（未开放 ↔ 已开放 + toast「已对客户开放/已对客户隐藏」）→ T5 客户亮色门户（四统计卡/阶段交付物/验收中心）+ 在线确认（签署人：张三客户回显、待验收单 1→0、无残留确认按钮）→ T6 无效 token「分享链接不存在或已被删除」。收尾清理 3×200。

## 〇七、本轮发现并已修复的问题（R3.4 轮）

| # | 严重度 | 模块 | 问题 | 修复 |
|---|--------|------|------|------|
| 1 | P2 中 | 客户门户 | **交付物列表不跟随「门户所属项目」选择器**：`api.ts` 拦截器以当前工作区覆盖显式 `X-Workspace-Id` → 选择器切项目后文件页仍取当前工作区文件 | 拦截器对已显式指定该头的请求豁免覆盖；`usePortalFiles` 显式传选择器 wsId |
| 2 | P2 中 | 客户门户 | **管理台聚合验收单缺关联交付物标题位**：前端验收单行「关联交付物：…」渲染依赖 `files[]`，聚合未返回 | 聚合补 `files[]` 标题位；冒烟 +1 断言（43→44） |

环境伪影（非产品问题，ZCode IAB）：
- **剪贴板 readText 拒绝**（navigator.clipboard 权限）→ `powershell Get-Clipboard` 取回完整分享地址作复制证据。
- **截图间歇 30s 超时**（本轮 2 次，1 次重试即恢复）：T4 隐藏态截图丢失，以行文本「…初验未开放」读数作证据；最终态截图在案。
- **下载 sink 不可见**：`waitForEvent('download')` 超时、磁盘无产物 → 下载证据改三层：响应头（`Content-Disposition: attachment; filename="r34-gui.txt"`）+ E2E `suggestedFilename` 断言 + 冒烟内容/附件头断言。
- **getByLabel 不识别 aria-label**（liquid UI 组件）+ **liquid-btn `locator.click()` 超时**（hit-test 证明无遮挡）→ 改坐标点击 / `[role=option]` 矩形转储选择。

## 〇四、R3.3 轮（2026-12-17）验证记录

- API 冒烟 `r33-smoke.mjs` **36/36**：权限矩阵（executive 全局/项目 200、PM 全局 403/项目 200、Dev 项目 403、Dev 导出 403）、参数校验 400 ×7（非法日期/月份、跨类型参数、from>to、非法 type/format）、工时联动精确断言（登记 1.5h → 周报合计 0→1.5、透视合计 +1.5 → 删除回落 0）、月报成本字段、导出 6 组魔数断言（xlsx=PK / pdf=%PDF- + 附件头）。
- E2E `r33.spec` 4/4：executive 三视图（周报 KPI/口径条 → 月报经营条 → 透视表结构）+ xlsx/pdf 下载文件名；system_admin ⌘K 跳转；PM 范围选择器定位园区门禁系统 + 导出；Dev 在园区门禁系统（dev 角色）侧栏与 ⌘K 均无报表中心入口、直达 /reports 兜底到个人工作区报表。
- GUI 模拟操作实测（ZCode 内嵌浏览器，黑盒，截图 `gui-test-screenshots/r33-t01~t11`）：高管登录 → 侧栏入口 → 周报（新增 9/完成 1/工时 6h/风险 47/80）→ 月报（人力成本 + 本期回款到账 300,000 元 / 到期未回 480,000 元）→ 工时透视 → 导出 xlsx/pdf toast → 周期联动（锚点 2026-12-10 → 统计周期 2026-12-07 ~ 2026-12-13）→ 范围联动（全部项目 → 项目「我的工作区」）→ Dev 权限显隐。全部走通。
- 全量回归 53+1：首轮 1 例失败为 **r24.spec 测试基建问题**（`ensureUser` 直接复用磁盘缓存 token；JWT 有效期 7 天，.auth-cache.json 中 2026-12-01 轮 token 已过期 16 天 → `/auth/me` 401）。修复：缓存 token 先经 `/auth/me` 校验、失效先登录再注册兜底（与 helpers.cachedLogin 同口径）。修复后 r24+r33 单跑 7/7，全量复跑通过。

## 〇五、本轮发现并已修复的问题

| # | 严重度 | 模块 | 问题 | 修复 |
|---|--------|------|------|------|
| 1 | P3 低 | 报表中心 | **工时透视表在项目列极多时（测试库 83 个项目）部门/成员固定列被压成竖排单字**，可读性差（GUI 实测发现） | 表格加 `min-w-max` + 部门/成员列 `min-w` + `whitespace-nowrap`，多列时横向滚动查看；修复后实测部门列恢复 112px 正常排版 |
| 2 | P2 中 | E2E 基建 | r24.spec `ensureUser` 无校验复用过期缓存 token → 全量回归稳定 1 例失败（`meB.user.id` undefined） | 缓存 token 先 `/auth/me` 校验；失效先 login、再 register 兜底 |
| 3 | P3 低 | E2E 基建 | full-loop.spec 评论断言 `getByText(/需求已进入开发实现…/)` 同时命中评论流与实时通知条目 → strict mode violation 轮换性 flaky | 改 `.first()`（两个合法位置任一可见即成立）；修复后单跑一次通过 |

环境伪影（非产品问题）：
- ZCode 内嵌浏览器 rAF 冻结（既有伪影）：Playwright locator 点击的动画稳定性检查超时（改坐标点击绕过）、路由切换动画视觉延迟（DOM 实际已渲染）、列表/页面滚动操作超时（运行时不支持，改重新进入页面复位）。真实 Chromium（仓库 Playwright）不受影响。
- 内嵌浏览器不暴露 blob 下载产物（download 事件拿不到文件名）—— 导出文件本身由 API 冒烟（魔数断言）+ 真实 Chromium E2E（download 事件 + 文件名后缀）双重覆盖，GUI 层以 toast 反馈为证。

## 〇三、R3.2 轮（2026-12-01）验证记录

- API 冒烟 24/24：权限矩阵（Dev 读合同 200 / 写 403 / 读成本 403）、节点三态流转（paid → 撤销 → overdue）、进度 30% 精确断言、参数 400、到期提醒产生 + 3 天去重、成本 = 工时 × 主属部门单价（200 元/h × 2h = 400 元精确命中）、驾驶舱经营/交付盘新字段。
- E2E r32.spec 3/3：PM 录入合同额 → 建节点 → 到账/撤销（徽标翻转）→ 自清理；admin 设部门单价 → 总览成本卡 → 驾驶舱三卡联动；成员侧不显示成本与编辑入口。
- 本轮未发现产品缺陷；首轮 E2E 中「撤销到账命中旧节点行」为测试选择器问题（历史冒烟遗留节点），已改为按节点名重定位并补自清理。

## 〇、R3.1 轮（2026-11-30）主流程验证（全部走通 ✅）
> 测试账号：admin@slpm.local（system_admin）、chen_po@slpm.test（陈产品/PO）、wang_pm@slpm.test（王项目/PM）、li_dev@slpm.test（李开发/Dev）、zhao_qa@slpm.test（赵测试/QA）、liu_boss@slpm.test（刘总/高管候选人），口令 Test1234（仅本地测试库）
> 范围：除「智能分析」外全部页面与按钮；设置中心本轮覆盖组织架构（高管授权/部门）与工作日历，其余页签沿用既有回归
> 环境说明：ZCode 内嵌浏览器在隐藏页签下 rAF 冻结 → framer-motion `AnimatePresence mode="wait"` 内容切换不完成（与 TEST-ISSUES 2026-09-04 第三节同一伪影）。本轮交互测试以仓库 Playwright（真实 Chromium、rAF 正常）为主通道，GUI 实测覆盖账号注册/登录/登出、组织架构、导航接入。

系统管理员首登（随机密码文件）→ 注册五个角色账号 → admin 于设置中心·组织架构**授予/撤销高管**（审计 `executive_grant`）→ 领导驾驶舱三张盘渲染（经营漏斗 / 部门工时 + 成员 Top10 / 项目健康度 + 逾期 Top10）→ executive 根路径默认着陆 /executive → 非高管导航不可见、直达 403 友好降级。
四角色闭环（`e2e/full-loop.spec.ts`，一次通过）：PO 产品线 + v1.0.0 + Release Notes → PM 项目 + 项目档案（客户/合同/预算）+ 阶段流转（立项→招投标→合同签订→开工）+ 邀请 Dev/QA/PO → PO **关联项目到产品线** → 需求池指派负责人与版本 → Dev 看板拖拽推进（需求评审→开发实现）→ 登记工时 3h → 评论 @提及 → QA 提 Bug（测试验证阶段、指派 Dev）→ Dev 回复修复 → QA 标记完成 → PM 工时批准 → 甘特渲染 → 驾驶舱数据联动。

## 〇二、本轮发现并已修复的问题

| # | 严重度 | 模块 | 问题 | 修复 |
|---|--------|------|------|------|
| 1 | P1 高 | 演示种子 | **演示项目永不播种**：`/register` 同一事务先建默认工作区，再调 `seedDemoForUser`（条件「库内无工作区」）→ 条件恒假，死代码 | 条件改「注册前库内工作区数 === 0」传 `force`；`seedDemoForUser` 打通 force 路径。实测全新注册播种「演示项目」+ 6 条【示例】任务 |
| 2 | P3 低 | 设置中心 | 「减弱动效」开关无任何消费者（只写 dataset 属性） | `lib/reduceMotion.ts`（localStorage + dataset + 事件）→ App 根 `MotionConfig reducedMotion` + CSS 全局过渡降级 |
| 3 | P1 高 | 产品线 | **关联项目后需求池/负责人下拉不刷新**：`useLinkWorkspace`/`useUnlinkWorkspace` 不失效 `product-tasks`/`product-members`/`product-stats` → 需求池空、成员选择器空 | 补齐三类缓存失效（full-loop E2E 发现并回归） |
| 4 | P3 低 | 团队协作 | 连续邀请时角色选择器保留上一次角色 | 邀请成功后重置默认 Dev |
| 5 | P1 高 | 工作区切换 | **切换工作区不失效 `tasks-deps` 等缓存**：甘特图（`['tasks-deps']`）展示上一个工作区的数据/空态；同类受影响：任务/文件/知识库回收站、工时明细与汇总、协作页成员/在线状态 | `setCurrentWorkspace` 补齐 9 类工作区维度缓存失效 |
| 6 | P2 中 | 构建 | `package.json` 的 `prisma.seed` 指向不存在的 `prisma/seed.ts` → `prisma migrate reset` 每次失败 | 移除死配置（演示种子走 `npm run seed:demo`） |

环境伪影（非产品问题）：
- **ICS 用例月末跨月**：11-30 运行时「+2 天」落到 12 月，导出 ICS（当月口径）按钮禁用。full-sweep 用例改为目标日固定当月内。
- **E2E 世界账号改名后 avatar 未同步**（李航→李开发，头像首字母残留）：世界重建脚本补 avatar 更新。

## 一、主流程验证（2026-09-04 轮，全部走通 ✅）

产品线创建 → 版本管理（v1.0.0 + Release Notes）→ 项目（工作区）创建 → 成员邀请与角色分配（PO/PM/Dev/QA）→ 项目关联到产品线 → 产品经理创建需求并跨项目指派 → 开发拖拽推进（需求评审→开发实现）→ 任务清单勾选 → 评论 @提及 → QA 提 Bug（测试验证阶段）→ 开发修复回复 → QA 回归关闭 Bug → 通知全链路（指派/提及/站内信）。

## 二、发现并已修复的问题（2026-09-04 轮）

| # | 严重度 | 模块 | 问题 | 修复 |
|---|--------|------|------|------|
| 1 | P0 严重 | 产品线 | **新建产品线刷新后彻底不可达**：GET /api/products 仅按「工作区成员关系」推导产品列表，漏掉 `ownedProducts`。新产品线（0 关联项目）创建成功后刷新即消失，且 UI 无任何入口可再触达（产品页空态 → 无法关联项目 → 死循环） | product.routes.ts：列表合并 ownedProducts，负责人视作 admin；与 requireProductAccess 授权对齐 |
| 3 | P1 高 | 任务详情页 | 「所属项目」永远显示「我的工作区」：`AISmartDetailPanel` 渲染旧 demo 字段 `task.project`，后端 GET /tasks/:id 也不返回 workspace | 后端 include workspace；前端渲染 `task.workspace?.name` |
| 4 | P1 高 | 工作区上下文 | **刷新后工作区永远回到第一个**：AppContext 同步 effect 在启动时（user 尚未从 /auth/me 恢复）以 `user=null` 先跑一遍，执行 `workspaceStore.clear()` 把持久化选择抹掉 | 增加 prevUserIdRef 区分「真实登出」与「启动未恢复」，仅真实登出时清除 |
| 6 | P1 高 | 日程/任务时间 | **时区漂移**：编辑回显直接对 ISO 字符串 `slice(0,16)`（UTC 时刻），保存再按本地时区解析 → UTC+8 下每次「编辑-保存」时间偏移 8 小时；新增任务默认截止时间同样偏移。涉及 ScheduleManagementPage / EditTaskModal / NewTaskModal | 新增 `lib/datetime.ts` 的 `isoToLocalInput()` 统一转换 |
| 7 | P2 中 | 文件版本历史 | `FileVersionHistory` 用 `versions.length <= 1` 判断空态：仅 1 个归档版本时误显示「当前为首个版本(v2)」并隐藏回滚入口 | 条件改为 `length === 0`，文案修正 |
| 8 | P1 高 | 任务看板布局 | **1280px 视口下右侧详情面板（z-index:2）覆盖工具栏**，「批量/状态/优先级」按钮真实点击被拦截（elementFromPoint 验证） | ≤1280px 断点改 1279px；单列模式行高按内容撑开、右侧面板 z-index:auto |
| 9 | P1 高 | 任务看板布局 | **甘特图时间线盖住看板卡片**：`.board-body` 的 `height:100%` 阻止 flex 收缩，任务多时甘特自然高度侵占看板区域，720p 下卡片不可点（E2E 捕获） | board-body 改 `flex:1 1 0 + min-height:220px`；timeline-slot 限高 38% + 内部滚动 |

## 三、确认的非问题（测试环境伪影）

- 自动化浏览器隐藏页签中 rAF/WAAPI 时钟冻结 → framer-motion 退出动画不完成、DOM 残留。真实前台浏览器不受影响。已用仓库 Playwright（真实 Chromium）建立稳定回归替代。

## 四、记录为演进项的功能缺口

> **2026-09-08 更新**：以下 4 项已在 R1 阶段（执行层补全）全部落地，详见 `CHANGELOG.md`。

| # | 严重度 | 模块 | 缺口 | 状态 |
|---|--------|------|------|------|
| 2 | P2 中 | 需求指派 | 新增任务时无法指定负责人（硬编码当前用户），编辑弹窗负责人只读；改派只能去「产品管理页 → 跨项目需求 → 任务详情」。建议：NewTaskModal 增加成员选择器 + 任务详情页支持改派 | ✅ R1.2 已修复：New/Edit 弹窗成员选择器 + 详情面板直接改派 |
| 5 | P3 低 | 任务详情页 | 详情页向用户展示 cuid 原文，建议改为业务编号（T-0001）或移除 | ✅ R1.3 已修复：全局 T-x 业务编号（发号器 + 回填） |
| 10 | P3 低 | 协作页 | 「发消息」对自己卡片也可点击，提交时提示「不能给自己发送站内信」；建议直接禁用自己的发消息按钮 | ✅ R1.2 已修复：自发消息按钮禁用 |
| 11 | P3 低 | 批量操作 | 批量删除为「归档进回收站」语义，但按钮文案为「删除」，易造成误解；建议文案改为「移入回收站」 | ✅ R1.2 已修复：批量按钮改「回收站」，行为真实软删除 |

## 五、安全扫描遗留 advisory（人工确认，接受为设计内风险）

提交门禁（Mimosa）对以下 3 处报 static advisory（污点链：HTTP 请求输入 → AI fetch sink），经人工确认**不构成可利用路径**，接受为设计内风险：

- `ai.routes.ts` 的 `callChatCompletion` / `callChatCompletionStream`（3 处调用点）：AI 代理功能本身要求 fetch「管理员配置的 baseURL」。既有防线（P7，已在产线运行）：baseURL 仅为 `system_admin` 可写、写入时 `validateAiBaseUrl` 校验协议白名单（http/https）+ 拒绝私网/保留段/localhost、API Key AES-256-GCM 加密存储、上游错误脱敏、30s/60s 超时、AI 接口按用户限流。DNS rebinding 二次校验按原设计留给生产网关。
- 封印扫描产物：scan-2026-09-07T01-45-25-8e5aed68（verdictEffect: none，advisory 注明「需人工确认真实数据流和可利用性」）。
- 本轮实际完成的整改：文件存储路径改用 `basename` 清洗 + 鉴权工作区目录拼接（防穿越）；`parseMentions`/IP 解析弃用 `regex.exec`；演示种子口令环境变量化。

## 六、回归测试

- `e2e/full-sweep.spec.ts`：15 个用例覆盖登录校验/忘记密码、⌘K + N 快捷键、亮色模式持久化、任务编辑/评论/回收站/甘特、日程冲突 + ICS、知识库全 CRUD、产品页签/新建版本/跨项目改派、角色导航差异、站内信、项目总览。**连续两轮 15/15 通过**。
- 原有 `e2e/smoke.spec.ts` 3/3 通过。
- 前后端 `tsc --noEmit` 零错误。
