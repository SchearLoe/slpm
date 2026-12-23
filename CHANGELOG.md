# 更新日志

本文件记录 SLPM（Smart Liquid Project Manager）项目的所有功能演进。按日期倒序排列。

---

## 2026-12-23

### R3.4：客户门户 —— 只读分享链接 / 阶段交付物开放 / 验收在线确认（姓名回传）

按《功能演进计划.md》R3 主线推进 R3.4（原「对外协同（可选）」转正交付）。1 个数据库迁移（`20261223011851_r34_portal`）。签字回传形式经确认为**仅姓名输入**（无签字画板）；门户页为**亮色独立布局**（无侧栏/顶栏）。

#### 数据模型

- 新模型 `PortalShare`（分享链接）：`{ workspaceId, token(32 位 hex，免登录寻址), label, expiresAt?, revokedAt?, viewCount, lastViewedAt, createdBy }`。
- 新模型 `AcceptanceRecord`（验收单）：`{ workspaceId, title, stage, description, status(pending/confirmed/void), fileIds[], signerName, comment, confirmedAt, confirmedIp, createdBy }`。
- `FileRecord` 增加 `portalVisible`（客户可见开关）与 `stage`（阶段归属，如「初验」）。

#### 后端

- **门户路由**（`portal.routes.ts`，双挂载）：
  - 管理端（`/api/workspaces`，admin/pm）：`GET /:id/portal` 聚合（shares + acceptances + visibleFileCount，验收单含关联交付物标题位）；分享链接 `POST/PATCH/DELETE .../portal/shares[/:id]`（生成/吊销/恢复/改名/改永久/删除）；验收单 `POST/PATCH/DELETE .../portal/acceptances[/:id]`（新建/改/作废/重开——重开清空签署人/删除；无效 fileIds 与空标题 400）；交付物 `PATCH .../portal/files/:fileId`（portalVisible + stage）。
  - 公开端（`/api/portal`，token 免登录）：`GET /:token` 门户快照；`GET /:token/files/:fileId/download` 交付物下载（attachment 头；隐藏后 404）；`POST /:token/acceptances/:accId/confirm` 客户在线确认（signerName trim、备注、时间 + IP 落库；重复确认 409、空姓名/超长备注 400、不存在 404；管理端收验收确认通知）。
- **最小披露快照**：项目基本要素（名称/阶段/客户/合同号/计划起止）+ 统计（任务/里程碑/进度）+ 已开放交付物 + 验收单 —— **不含成员/成本/工时**；分享行附访问计数与最近访问时间（best-effort 异步累计）。
- 错误口径：无效/已删 token 404「分享链接不存在或已被删除」；吊销 403「分享链接已被吊销」；过期同 403 口径。

#### 前端

- **管理台门户页**（`PortalPage.tsx`，`/portal`）：「门户所属项目」选择器（跟随所选项目取数，显式 `X-Workspace-Id`）+ 三分区页签 —— 分享链接（生成/复制完整地址/吊销/恢复/删除、有效期与访问统计、状态徽标）；验收单（新建：标题/说明/交付物 chips 关联（≤20）、状态徽标待确认/已确认/作废、关联交付物展示、作废/重开/删除）；交付物开放（客户可见开关 + 阶段归属，toast 反馈）。
- **客户门户页**（`CustomerPortalPage.tsx`，`/p/:token`）：亮色独立布局（无侧栏/顶栏，页脚「本门户由 SLPM 生成 · 只读视图（验收确认除外）」）—— 四统计卡、阶段交付物列表（下载链接）、验收中心（确认弹窗：签署人姓名 + 备注；确认后行内回显「签署人 · 时间 · 备注」）；无效 token / 已吊销降级页（复用后端错误文案）。
- 新查询层 `portalQueries.ts`（管理端 `['portal', wsId]` / 客户端 `['portal-public', token]` 两族键；`usePortalFiles` 显式 X-Workspace-Id 跟随选择器）；入口：侧栏「客户门户」（pm/admin）+ ⌘K；`api.ts` 拦截器对**已显式指定** `X-Workspace-Id` 的请求不再覆盖（选择器与当前工作区解耦的关键）。

#### 测试与修复

- API 冒烟 `slpm-server/scripts/r34-smoke.mjs` **44/44 通过**：权限矩阵（PM 200、Dev/executive 403）、交付物上传 + 可见性、token 32 hex、有效期、快照最小披露、下载内容一致 + 附件头、隐藏后下载 404、访问计数、吊销/恢复/改名/改永久、验收单全链路（pending → 确认 trim/时间/IP/备注 → 重复 409 → 空名/超长 400 → 不存在 404 → 通知 → 作废 409 → 重开清空）、清理。
- E2E 新增 `e2e/r34.spec.ts` **6/6 通过**（30.0s）：世界准备（setupWorld 预清理 + exact 匹配防严格模式冲突）、门户选择器联动、分享全链路、验收单全链路、交付物开放、token 降级页。
- GUI 模拟操作实测（内嵌浏览器，截图存 `gui-test-screenshots/r34-t1~t6`）：T1 生成链接 + 复制（系统剪贴板取回完整地址验证）；T2 吊销 → 客户端降级「分享链接已被吊销」→ 恢复；T3 新建验收单（关联交付物 chips「已选 1/20」）；T4 交付物开放开关（未开放 ↔ 已开放）；T5 客户亮色门户 + 在线确认（签署人回显、待验收单 1→0）；T6 无效 token 降级页，全部走通。
- 修复：**交付物列表不跟随选择器**（`usePortalFiles` 补显式 `X-Workspace-Id`，配合 `api.ts` 覆盖豁免）；**管理台聚合验收单缺关联交付物标题位**（前端验收单行渲染依赖 → 聚合补 `files[]`，冒烟 +1 断言）。
- 前后端 `tsc --noEmit` 零错误。

#### 已知限制

- 签字回传为仅姓名输入（产品决策，无签字画板/图片签名）；后续如需画板可在确认弹窗内扩展。
- 免登录快照按 token 寻址：持有链接者即可见（无二次鉴权）；viewCount 计数含重复/机器人流量；敏感项目建议配合有效期 + 吊销管理。
- 内嵌浏览器（IAB）环境伪影：剪贴板 readText 拒绝、截图间歇 30s 超时、下载 sink 不可见（下载证据以响应头 + E2E 断言替代，见 TEST-ISSUES R3.4 轮）。

---

## 2026-12-17

### R3.3：报表中心 —— 周报 / 月报自动生成 · 三维工时透视 · xlsx/pdf 导出

按《功能演进计划.md》R3 主线推进 R3.3。**无数据库迁移、无 schema 变更**（纯既有业务表聚合）；slpm-server 新增依赖 `pdfkit`（+ `@types/pdfkit`）。

#### 后端

- **报表路由**（`report.routes.ts`，挂载于 `/api/reports`）：
  - `GET /weekly?date=&workspaceId=`：项目周报 —— 锚点日期所在周一~周日（本地时区）。逐项目聚合：当前阶段 + 周期内阶段流转（审计 `workspace_stage_change`）、任务新增/完成/逾期、里程碑到期/达成/逾期、周期工时与成员分布、工时偏差、R3.2 回款（本期到账 / 到期未回）；汇总层含风险项目计数、成员工时 Top10、阶段漏斗。
  - `GET /monthly?month=&workspaceId=`：项目月报 —— 自然月口径，另含人力成本（周期工时 × 成员主属部门单价 + 未计费工时）与回款经营条。
  - `GET /hours-matrix?from=&to=&workspaceId=`：「项目 × 部门 × 人」三维工时透视 —— 行=部门→成员（含部门小计、未分配部门），列=项目（按工时降序）+ 合计，总合计。口径：**按成员主属部门归集，一人一行，合计可加总**（与成本单价同口径；区别于驾驶舱资源盘的多部门重复计入口径）。
  - `GET /export?type=weekly|monthly|hours&format=xlsx|pdf&...`：导出 —— xlsx 走 exceljs（周报/月报：报表信息 + 项目进展 + 成员工时三 sheet；透视：矩阵单 sheet 含小计/合计行）；pdf 走 pdfkit 自绘表格（摘要 → 项目进展 → 成员工时 Top10 → 逾期任务 → 口径页脚；透视表横版）。中文字体按候选链探测系统单体 TTF（msyh/simhei/Deng/simfang/simkai，TTC 集合 pdfkit 0.21 不支持子集化），可用环境变量 `REPORT_PDF_FONT` 指定。导出写审计 `report_export`。
- **权限口径**（对齐 R2.4/R3.1/R3.2）：全局报表 executive/system_admin；项目报表该项目 admin/pm（高管可查任意项目）；导出同口径；其余 403。
- 聚合口径：周期内完成 = 当前已完成且周期内有更新（快照口径，统一覆盖单任务完成/批量改状态两条路径）；周期内新增 = createdAt 落在周期；逾期与里程碑逾期截至统计时点。

#### 前端

- **报表中心页**（`/reports`，`ReportsPage.tsx`）：周报 / 月报 / 工时透视三视图切换；周期选择（周锚点日期 / 月份 / 透视起止）；范围选择器（高管「全部项目 + 全部项目清单」，PM/Admin 仅自己管理的项目）；KPI 四卡 + 口径说明条（统计周期 / 统计范围 / 统计时点 / 口径注释）+ 项目卡网格（阶段徽标、四格指标、成员工时 chips）+ 成员工时 Top10 + 逾期任务清单 + 月报经营条（人力成本 / 回款）；透视表横向滚动（min-w-max 保证固定列不被压扁）；非 PM/Admin 用户友好空态，非高管默认定位到自己管理的第一个项目。
- 入口：侧栏「报表中心」（pm/admin navOrder + executive/system_admin 用户级补位注入，dev/qa/po 在项目工作区不可见）；⌘K 命令面板同步接入。
- 新 Hook：`useWeeklyReport` / `useMonthlyReport` / `useHoursMatrix` / `downloadReportExport`（blob 下载，解析 Content-Disposition 文件名）。

#### 测试与修复

- API 冒烟 `slpm-server/scripts/r33-smoke.mjs` **36/36 通过**：权限矩阵（exec 全局/项目 200、PM 全局 403/项目 200、Dev 403、导出 403）、参数校验 400 ×7、工时联动精确断言（登记 1.5h → 周报/透视合计 +1.5 → 删除回落）、月报成本字段、导出 6 组（xlsx PK 魔数 / pdf %PDF- 魔数 + 附件头）。
- E2E 新增 `e2e/r33.spec.ts` 4 用例：executive 三视图渲染 + xlsx/pdf 下载文件名断言；system_admin ⌘K 跳转；PM 范围选择器定位项目 + 导出；Dev 在项目工作区无入口（侧栏 + ⌘K 双确认）+ 直达 /reports 落到个人工作区报表。
- GUI 模拟操作实测（内嵌浏览器，截图存 `gui-test-screenshots/r33-t01~t11`）：登录 → 周报 → 月报（回款 30 万/48 万经营条）→ 透视 → 导出 toast → 周期联动（锚点 12-10 → 周期 12-07~12-13）→ 范围联动 → Dev 权限显隐，全部走通。
- 修复：**透视表多列布局**（项目列极多时部门/成员固定列被压成竖排 → `min-w-max` + 固定列 nowrap，横向滚动查看）；**r24.spec 测试基建**（`ensureUser` 直接复用磁盘缓存 token，JWT 7 天过期后 401 → 补 `/auth/me` 校验 + 登录兜底）。
- 前后端 `tsc --noEmit` 零错误。

#### 已知限制

- pdfkit 0.21 对 TTC 字体集合（如微软雅黑 msyh.ttc）不支持子集化，中文 PDF 使用候选链中的单体 TTF（黑体 simhei 优先级最高可用）；如需雅黑风格可自备单体 TTF 并设 `REPORT_PDF_FONT`。
- 内嵌浏览器（ZCode IAB）隐藏页签下 rAF 冻结的既有伪影影响路由切换动画与滚动交互（见 TEST-ISSUES 环境说明），真实浏览器不受影响。

---

## 2026-12-01

### R3.2：成本与回款（轻量财务）—— 合同额 / 回款节点 / 人力成本

按《功能演进计划.md》R3 主线推进 R3.2。1 个数据库迁移（`20261201023221_r32_contract_payment`），无新增依赖。

#### 数据模型

- `Workspace` 新增 `contractAmount Float?`（合同额，元；空 = 未录入）。
- 新模型 `PaymentNode`（回款节点）：`{ workspaceId, name, amount, dueDate?, paidAt?, note, order }`，随项目级联删除；状态派生（paid / overdue / pending），不落库。
- `Department` 新增 `costRate Float?`（人力成本单价，元/工时，部门均值口径；空 = 该部门工时不计成本）。

#### 后端

- **合同回款路由**（`contract.routes.ts`，挂载于 `/api/workspaces`）：
  - `GET /:id/contract`：合同额 + 节点列表 + 回款汇总（计划/已到账/进度%）。成员任意角色可读；executive/system_admin 全局只读（驾驶舱口径）；**响应触发到期提醒扫描**（7 天内到期或已逾期未回款 → 通知工作区 admin/pm，同节点 3 天去重，best-effort 不阻塞）。
  - `PATCH /:id/contract`：维护合同额（PM/Admin，写审计 `contract_update`）。
  - 节点 CRUD：`POST /:id/payments` / `PATCH /:id/payments/:nodeId` / `DELETE /:id/payments/:nodeId`（均 PM/Admin，写审计）；`POST /:id/payments/:nodeId/paid`（到账登记/撤销，写审计 `payment_received`）。
  - `GET /:id/cost`：项目人力成本聚合（**仅 PM/Admin**，成本属经营敏感数据）—— 总工时/总成本/未计价工时/按月曲线/成员成本表。口径：工时 × 成员主属部门单价。
- **驾驶舱扩展**（`GET /api/executive/dashboard`）：经营盘新增 `contractTotal`（在营合同总额）/ `contractCount` / `paymentPlanned` / `paymentReceived` / `paymentProgress` / `overduePaymentCount`；交付盘新增 `totalLaborCost` 与项目级 `laborCost`。
- 部门 API：创建/编辑支持 `costRate`（system_admin），`publicDept` 下发单价供前端展示。

#### 前端

- **项目总览「合同与回款」面板**（`ContractPanel`）：合同额/合同号/客户展示、回款进度条、节点三态徽标（已到账/逾期/待回款）、到账登记/撤销、节点增删（二次确认）、人力成本行（合计 + 未计价提示 + 近月成本）；无数据且不可编辑不占版面。
- **驾驶舱**：经营盘补「在营合同总额 / 回款进度（节点口径）」块；交付盘头部「全局人力成本」+ 项目卡「成本 xxx 元」。
- **设置中心·组织架构**：部门编辑弹窗新增「人力成本单价（元/工时）」，部门树行显示单价徽标。
- 新 Hook：`useContract` / `useSetContractAmount` / `useCreatePaymentNode` / `useUpdatePaymentNode` / `useMarkPaymentPaid` / `useDeletePaymentNode` / `useProjectCost`。

#### 验证

- API 冒烟 `slpm-server/scripts/r32-smoke.mjs` **24/24 通过**：成员读/Dev 写 403、合同额维护、节点三态流转（paid→撤销→overdue）、进度 30% 精确断言、非法参数 400、到期提醒产生 + 3 天去重、成本单价 × 工时精确计算、Dev 读成本 403、驾驶舱经营/交付盘全部新字段。
- E2E 新增 `e2e/r32.spec.ts` 3 用例（PM 合同录入→节点→到账/撤销→自清理；admin 部门单价→总览成本→驾驶舱三卡；成员侧 403 兜底与编辑隐藏），测试节点自清理防堆积。
- 前后端 `tsc --noEmit` 零错误。

---

## 2026-11-30

### R3.1：领导驾驶舱（Executive Dashboard）—— 经营 / 资源 / 交付三张盘

按《功能演进计划.md》R3 主线落地 R3.1。无数据库迁移（`User.role` 为字符串字段，`executive` 值直接可用）。

#### 后端

- **新角色 `executive`**（用户级，全局只读）：由 `system_admin` 在设置中心·组织架构授予/撤销（`PATCH /api/users/:id/role`，白名单仅 `executive | 成员`，不提供 system_admin 授予入口避免权限面扩散；system_admin 与 executive 均可访问驾驶舱）。授权/撤销写审计日志（`executive_grant`）。
- **`GET /api/executive/dashboard`**（executive/system_admin，403 其余）：实时聚合三张盘，响应带 `generatedAt` 统计时点与 `month` 口径。
  - 经营盘：项目总数 / 在营 / 已关闭 + 11 阶段（立项→关闭）分布漏斗；
  - 资源盘：本月总工时、部门工时归集（TimeLog × UserDepartment，多部门成员计入每部门，与工时审批口径一致）、未分配部门工时提示、成员工时 Top10；
  - 交付盘：在营项目健康度（完成率 / 实际 vs 预估工时偏差 / 逾期任务 / 延期里程碑，无预估工时记 null 不误判）、风险项目计数、逾期任务 Top10（含 T-x 编号 / 负责人 / 项目）。
- 用户目录（`GET /api/users`）下发 `role` 字段供前端徽标与开关。

#### 前端

- **新页面 `/executive`（ExecutiveDashboardPage）**：四卡 KPI（在建项目 / 本月总工时 / 风险项目 / 逾期任务）+ 经营盘阶段漏斗条 + 资源盘部门工时条 + 成员 Top10 + 交付盘项目健康度卡 + 逾期任务表格；顶部标注实时聚合统计时点，全部只读。
- **导航接入**：侧边栏首位「领导驾驶舱」（仅 executive/system_admin 可见，不受工作区角色导航顺序影响）；⌘K 命令面板新增入口；executive 用户根路径默认着陆驾驶舱。
- **设置中心·组织架构新增「高管授权」卡片**（system_admin）：用户目录行内授予/撤销，系统管理员行不可操作。
- 新 Hook：`useExecutiveDashboard`（403 不重试）、`useSetUserRole`。

#### 顺带修复（本轮全功能实测发现）

- **Bug#1（P1 高）演示种子永不触发**：`/register` 在同一事务先建「我的工作区」再调用 `seedDemoForUser`，后者以「库内无工作区」为条件 → 条件恒假，演示项目成为死代码。修复：以「注册前库内工作区数 === 0」为准传入 `force`，并打通 `seedDemoForUser` 的 force 路径（已实测：全新注册播种「演示项目」+ 6 条【示例】任务）。
- **Bug#2（P3 低）「减弱动效」开关无消费者**：仅写 `data-reduce-motion` 属性。修复：`lib/reduceMotion.ts`（localStorage + dataset + 事件广播）→ App 根部 `MotionConfig reducedMotion`（弹簧/布局动画即时化）+ index.css 全局 CSS 过渡降级，设置真实生效。
- **Bug#3（P1 高）关联产品线后需求池/成员表不刷新**：`useLinkWorkspace`/`useUnlinkWorkspace` 未失效 `product-tasks`/`product-members`/`product-stats` 缓存 → 关联新项目后需求池为空、负责人选择器无成员，直至整页刷新。修复：补齐三类缓存失效（四角色全流程 E2E 发现）。
- **Bug#4（P3 低）邀请弹窗角色不重置**：连续邀请时角色选择器保留上一次的选择。修复：邀请成功后重置为默认 Dev。
- **构建（P2 中）`prisma migrate reset` 必然失败**：`package.json` 的 `prisma.seed` 指向不存在的 `prisma/seed.ts`。修复：移除死配置与死脚本（演示种子走 `npm run seed:demo`）。

#### E2E

- 新增 `e2e/r31.spec.ts` 4 用例：system_admin 三张盘渲染、高管授权卡片、授予→高管着陆→撤销全链路、普通成员导航不可见 + 直达 /executive 403 友好降级。
- 新增 `e2e/full-loop.spec.ts` 四角色全流程闭环单用例（PO 产品线+版本 → PM 项目+档案+阶段流转+邀请 → PO 关联+需求池指派 → Dev 拖拽推进+工时+@提及 → QA Bug 闭环 → PM 工时批准+甘特+驾驶舱联动）。
- 前后端 `tsc --noEmit` 零错误。

---

## 2026-10-10

### R2.4：权限细化 —— 部门维度工时可见性 + 审计项目筛选（R2 收官）

按《功能演进计划.md》R2 主线收尾 R2.4，并补齐 R2.0 遗留的节假日批量导入。无数据库迁移。

#### 后端

- **工时汇总三级可见性**（`GET /api/timelogs/summary`）：响应新增 `scope` 字段 —— `all`（PM/Admin，全员口径）/ `department`（部门主管，本人+本部门成员）/ `self`（普通成员，仅本人）。成员排行、任务分布、合计均基于收敛后的日志计算（口径一致）；`mine.*` 天然只含本人。任务详情面板的按任务工时（协作场景）保持全员可读不变。
- **审计日志项目筛选**（`GET /api/audit?scope=global`）：响应附带 `workspaces`（出现在审计日志中的项目 id+name 去重列表，≤200）作为筛选数据源；既有 `workspaceId` 查询参数（P8 已做 IDOR 防护）直接消费。
- **节假日批量导入**（`POST /api/holidays/bulk`）：单次 ≤100 条，同 `(workspaceId, date)` 幂等覆盖（事务内 update/create），返回 `{created, updated}`；权限口径与单条一致（工作区行 admin/pm、全局行 system_admin）。

#### 前端

- 工时统计页：数据口径提示行按 `scope` 显示「全员 / 部门主管视角（本人+本部门成员）/ 仅本人」。
- 设置中心审计页：全局视图新增「项目筛选」下拉（全部项目 + 出现过的项目）。
- 设置中心工作日历：新增「批量导入」弹窗 —— 每行 `YYYY-MM-DD 名称`（名称可空），非法行忽略，同日期覆盖，提交后显示新增/覆盖计数。

#### E2E 基建：测试数据堆积治理

- **根因**：历轮回归造数把园区门禁系统堆到 115 条任务，`GET /tasks` 默认 `pageSize=100` 把种子任务挤出默认页 —— full-sweep 依赖种子任务的「编辑任务/发表评论」用例开始稳定失败（单跑复现）。
- **修复**：两个用例改为**用例内自建任务 + 结束后归档自清理**（不依赖种子数据存活，本就更健壮）；一次性归档 111 条历史造数（看板回到 4 条种子任务）；用例超时 60s → 90s（高负载开发机的多步交互余量）。

#### 验证

- E2E 新增 `e2e/r24.spec.ts` 3 用例（三级可见性 API 断言、审计项目筛选、批量导入 UI + 幂等覆盖）；**全量 42 用例通过，单轮 3.5 分钟恢复正常**。
- 前后端 `tsc --noEmit` 零错误；生产构建通过。

---

### R2.3：项目档案增强 —— 合同要素 + 总览档案卡片

按《功能演进计划.md》R2 主线推进 R2.3。1 个数据库迁移（`20261010055420_r23_workspace_profile`），无新增依赖。

#### 数据模型

- `Workspace` 新增档案字段：`clientName`（客户名称）、`contractNo`（合同编号）、`budgetPersonDays`（预算人天，可空）、`planStart/planEnd`（计划起止）、`projectManager`（项目经理）、`preSales`（售前负责人）。经理/售前为姓名文本（档案性质，不关联用户账号）。

#### 后端

- `PATCH /api/workspaces/:id/profile`（PM/Admin）：档案维护；zod 校验（预算 ≥0、日期 ISO、长度上限）；可空字段支持置 null 清空；关闭态由 `requireWorkspace` 只读门禁统一拒绝（与 R2.2 联动）。
- `GET /workspaces` 与 `/auth/me`（全部 memberships 查询）返回档案字段。

#### 前端

- 项目总览页新增「项目档案」卡片：展示客户/合同编号/预算（人天）/计划起止/项目经理/售前；无档案且非管理角色不占版面，PM/Admin 见「完善档案」引导。
- 「编辑档案」弹窗（PM/Admin，关闭态隐藏入口）：7 字段表单，保存后 `refreshUser()` 同步卡片。

#### 验证

- API 冒烟 `slpm-server/scripts/r23-smoke.mjs` **11/11 通过**（权限 403、保存/回读、清空、负数预算/非法日期/超长字段 400、关闭态写拒绝）。
- E2E 新增 `e2e/r23.spec.ts` 2 用例（档案填写→卡片展示→清空、关闭态编辑入口隐藏/重开恢复）；**全量 39 用例通过**。
- 前后端 `tsc --noEmit` 零错误。

---

### R2.2：项目生命周期状态机 —— 阶段流转 + 关闭态只读归档

按《功能演进计划.md》R2 主线推进 R2.2。1 个数据库迁移（`20261010053011_r22_workspace_stage`），无新增依赖。

#### 数据模型

- `Workspace` 新增 `stage`（默认「立项」）+ `stageChangedAt/stageChangedBy`（最近一次流转时间与操作者，总览展示与审计追溯）。阶段枚举与真实交付周期对齐：**立项→招投标→合同签订→开工→开发→测试→上线→初验→终验→维保→关闭**（`lib/constants.ts` 共享常量，前后端同源）。

#### 后端

- `PATCH /api/workspaces/:id/stage`（PM/Admin）：阶段流转，同阶段幂等 no-op；写审计 `workspace_stage_change`（metadata 含 from→to）+ 站内信通知全体现存成员（操作者除外，「关闭」附只读提示）。
- **关闭态只读门禁**（`middleware/workspace.ts`）：工作区处于「关闭」时，`requireWorkspace` 对所有非 GET 请求统一 403（任务/日程/文件/工时/文章/评论等写操作全被拒）；阶段流转接口自身豁免（管理动作，用于退出关闭态）。查询不受影响。
- `GET /workspaces`、`/auth/me`（6 处 memberships 查询）、`GET /products/:id` 全部返回 `stage`。

#### 前端

- 项目总览页：阶段展示双形态 —— PM/Admin 且未关闭时为可流转下拉（流转后 `refreshUser()` 同步）；其他角色或已关闭时为静态徽标（关闭态灰色高辨识）。
- 项目总览页：「关闭」只读归档横幅（说明写操作会被拒 + 恢复路径）。
- 侧栏工作区切换器、产品页项目筛选下拉：阶段徽标/标注。

#### 验证

- API 冒烟 `slpm-server/scripts/r22-smoke.mjs` **18/18 通过**（初始阶段、权限 403、非法阶段 400、幂等 no-op、审计 from→to、通知发成员不发操作者、关闭态四类写拒绝 + GET 放行 + 流转豁免 + 重开恢复写）。
- E2E 新增 `e2e/r22.spec.ts` 2 用例（阶段下拉流转+回显、关闭态横幅+新建任务被拒+API 重开恢复）；**全量 37 用例（smoke 3 + full-sweep 15 + r1 7 + r2 7 + r21 3 + r22 2）通过**。
- 前后端 `tsc --noEmit` 零错误；生产构建通过；Mimosa 常规扫描 0 findings。

---

### R2.1：组织架构 —— 部门/分组 + 部门主管工时可见性

按《功能演进计划.md》R2 主线推进 R2.1。1 个数据库迁移（`20261010034018_r21_department`），无新增依赖。

#### 数据模型

- 新增 `Department { name, parentId, leaderId, archivedAt }`（组织级概念，不挂工作区；树形自引用；软删除）+ `UserDepartment { userId, departmentId, isPrimary }`（关联表同时覆盖主属与兼职多部门）。归属记录随部门归档保留，为「工时按当时部门归集」的历史快照留路。

#### 后端

- 新建 `routes/department.routes.ts`：
  - `GET /api/departments`（在职部门列表，全员可读，前端组树）；`POST`/`PATCH`/`DELETE :id`（system_admin）。
  - 写接口安全：入口 cuid 白名单、上级部门存在性校验、**防环**（沿祖先链上行判定）、成员 id 批量存在性校验；`memberIds` 全量替换走集合差量（deleteMany notIn + createMany skipDuplicates）同事务；归档为软删除并写审计（`department_create/update/archive`）。
- 新建 `routes/users.routes.ts`：`GET /api/users` 用户目录（仅 system_admin，含各用户在职部门），组织架构分配成员的选择器数据源。
- `GET /api/workspaces/:id/members` 返回值新增 `departments`（在职归属，主属在前）——协作页徽标、选择器分组、成员检索的数据源。
- **部门主管工时可见性**（R2.1 里程碑）：`GET /api/timelogs?userId=` 的「非管理角色只能看自己」限制放开一档 —— 部门主管（`Department.leaderId`，在职部门）可查看本部门成员的工时明细；移出部门立即失效。汇总接口本就全员可见，主管自此可下钻明细。

#### 前端

- **设置中心新增「组织架构」页签**：部门树展示（缩进层级 + 主管徽标 + 成员头像组 + 人数）；system_admin 可新建根部门/子部门、编辑（名称/上级/主管/成员勾选列表，支持姓名邮箱搜索）、归档（二次确认，成员归属保留）；非管理员只读并提示联系管理员。
- **团队协作页**：新增部门筛选 pill（`全部部门` + 各部门人数）；成员卡新增主属部门徽标（多部门悬停展示全部）；部门下无成员时给空态引导。
- **负责人选择器按部门分组**：`LiquidSelect` 支持选项 `group` 字段（未分组排在最前，组头不可点）；新建任务/编辑任务/智能详情改派三处共用 `lib/memberOptions.ts`，按成员主属部门聚类。
- types/queries：`Department`/`DirectoryUser` 类型与 `useDepartments`/`useCreateDepartment`/`useUpdateDepartment`/`useDeleteDepartment`/`useDirectoryUsers`。

#### E2E 基建：认证限流与随机抖动根治

- **根因**：认证接口 `authLimiter`（10 次/分/IP）与通用 `apiLimiter`（300 次/分/IP）在全量回归中被打爆 —— 实测一轮触发 15 次 429（GET /tasks、POST /tasks 等业务请求），造成与限流无关的用例随机失败（失败者每轮轮换、单跑必过）。
- **修复**：
  - 新建 `e2e/helpers/auth.ts`：token 持久化到磁盘（`e2e/.auth-cache.json`，已 gitignore），跨 spec 文件复用；`/auth/me` 不限流，复用前先校验有效性。全运行期每个账号至多登录一次。
  - r1 / smoke / full-sweep / r2 的 UI 注册用例改为共享账号模式（首个用例 UI 注册并缓存 token，其余注入复用）；r2.1 管理员账号固定邮箱，重跑直接复用。
  - `apiLimiter` 300 → 1000/分/IP：数据密集页（看板/总览每次进页聚合十几个接口）正常快速切页即可触顶 300，对自托管团队工具 1000 仍是有效的滥用防护线；`authLimiter` 维持 10/分 不变（爆破防护不动摇）。
  - 限流器触发时打点日志（`[rateLimit]`），运维/E2E 可定位。
  - `playwright.config.ts` retries 0 → 1（兜底环境抖动；真回归两轮同处失败不会被掩盖）。

#### 验证

- API 冒烟 `slpm-server/scripts/r21-smoke.mjs` **23/23 通过**（写权限、防环、成员接口归属、主管可见性开/关、软删与悬挂父级）。
- E2E 新增 `e2e/r21.spec.ts` 3 用例（设置页部门树管理全流程、协作页徽标+筛选、选择器分组）；**全量 35 用例（smoke 3 + full-sweep 15 + r1 7 + r2 7 + r21 3）连续两轮通过，单轮 2.8 分钟、零重试**。
- 前后端 `tsc --noEmit` 零错误；生产构建通过。

---

### R2.0：快赢三件 —— 任务关注 + 文件/知识库回收站 + 工作日历

按《功能演进计划.md》R2 版本计划推进快赢件（R2.0），激活 `TaskWatcher` 死模型、补齐文件/知识库与任务侧对称的软删能力、落地工作日历。1 个数据库迁移，无新增依赖。

#### 数据模型（迁移 `20261010020805_r2_watcher_trash_holiday`）

- `UserSettings.notifyWatch`（关注动态偏好，默认开）
- `FileRecord` / `KnowledgeArticle` 新增 `archivedAt + archivedBy`（回收站软删除；彻底删除才清资源）
- 新增 `Holiday` 表（date 存 `VARCHAR(10)` 本地日历日字符串，同 TimeLog 规避时区漂移；workspaceId 可空=全局假期）

#### R2.0.1 任务关注（激活 TaskWatcher）

**后端**（`task.routes.ts` + `notify.ts`）
- `POST /tasks/:id/watch` / `DELETE /tasks/:id/watch`（upsert 幂等，写活动流「关注了任务/取消了关注」）
- 自动关注：创建者+被指派人建任务时默认关注；改派后新负责人自动关注
- 通知链路 `notifyWatchers()`：状态/阶段/优先级/截止日变更、完成任务、评论 → 通知全部关注者（type=`watch`，正文带 `[T-x]` 编号）；被 @ 者只收 mention 不重复打扰；按收件人 `notifyWatch` 偏好过滤 + WebSocket 实时推送
- 列表/详情/创建响应均返回 `watchers`（创建响应重查一次，前端乐观缓存依赖）

**前端**
- 任务详情面板新增关注按钮（关注态 emerald 高亮）+「关注者」头像组（自己的头像描边）
- 看板新增「我关注的」筛选页签（客户端按 watchers 过滤）
- 通知弹窗新增「关注动态」类型（sky 配色 + Eye 图标 + 类型筛选）；设置页通知偏好新增「关注动态」开关；`/auth/me` 与 GET/PUT /settings 全链路携带 notifyWatch

#### R2.0.2 文件/知识库回收站

**后端**（`file.routes.ts` / `article.routes.ts`）
- `DELETE /files/:id`、`DELETE /articles/:id` 改软删除（写 `archivedAt/archivedBy`，文件审计 `file_trash`）；回收站内文件不再出现在主列表，同名重传建新记录（不再误归档版本）
- `POST /:id/restore` 恢复（文章限作者或 admin/pm，审计 `file_restore`）
- `DELETE /:id/purge` 彻底删除：仅 admin/pm；文件连带清理全部版本磁盘文件（路径白名单校验收敛在 `lib/fileCleanup.ts`，cuid 入口校验 + basename 白名单 + resolve 包含性三重防护），审计 `file_purge` / `article_purge`
- 列表支持 `?trash=true` 查回收站；知识库回收站内文章详情 404（不可达）

**前端**
- 文件页/知识库页新增「回收站」入口（带数量角标）→ 弹窗内恢复/彻底删除（彻底删除仅 admin/pm 可见，二次确认）
- 删除确认弹窗改为「移入回收站」语义，与任务回收站文案对齐

#### R2.0.3 工作日历（跳过节假日）

**后端**（新建 `routes/holiday.routes.ts`）
- `GET /api/holidays`（全局 + 当前工作区，日期升序）；`POST`（工作区行 admin/pm、全局行 system_admin，同 `(workspaceId, date)` 幂等覆盖，日期格式白名单）；`DELETE /:id`（行归属判权）
- 路由入口 cuid 白名单校验（同 purge 模式，过 Mimosa 门禁）

**前端**
- 新增 `lib/workday.ts`：`isWorkday / shiftWorkdays / workdaysBetween`（周末 + 节假日口径，400 步进保护）
- 甘特图接入：拖拽平移 N 格 = N 个**工作日**（预览与落库同口径，落点跳过周末/节假日）；任务条 tooltip 展示「N 个工作日」；表头注明工作日口径
- 设置中心新增「工作日历」页签：添加节假日（日期 + 名称 + 可选全局[仅 system_admin]）、按年倒序列表（全局/工作区徽标）、删除；admin/pm 可管理，其他角色只读

#### 附带修复

- 评论关注通知原来误包在 `if (mentions.length > 0)` 内 —— 无 @ 评论不通知关注者；已改为全部评论通知（被 @ 者去重）
- 关注按钮点击后详情面板不刷新 —— `selectedTask` 是独立缓存副本，就地更新修复

#### 验证

- API 冒烟 `slpm-server/scripts/r2-smoke.mjs` **41/41 通过**（自动关注、幂等关注、状态/评论动态通知、被 @ 去重、取关停推、改派自动关注、文件/文章软删→恢复→彻底删除全链路、彻底删除后下载 404、节假日权限/幂等覆盖/格式校验、notifyWatch 偏好读写）
- E2E 新增 `e2e/r2.spec.ts` 7 用例（关注按钮态、我关注的筛选、跨角色关注动态通知、文件回收站恢复、知识库回收站恢复、节假日维护、甘特工作日 tooltip）；**全量 32 用例（smoke 3 + full-sweep 15 + r1 7 + r2 7）通过**
- 前后端 `tsc --noEmit` 零错误；生产构建通过
- 注：全量回归曾出现「每分钟 10 次认证限流」导致的随机注册失败 —— r2 用例已改为单账号共享（API 注册 1 次 + token 缓存复用），降低认证调用密度

---

## 2026-09-08

### R1：执行层补全 —— 工时闭环 + 任务编号 + 指派体验 + 甘特增强

按《功能演进计划.md》推进 R1 阶段，交付「派活 → 干活 → 记工时 → 月度确认」完整闭环。2 个数据库迁移，新增依赖 `exceljs`。

#### R1.1 工时记录与统计（最高优先）

**数据模型**（迁移 `20260908000000_r1_timelog_task_number` + `20260908000100_r1_lock_completed_tasks`）
- 新增 `TimeLog` 模型（taskId / workspaceId / userId / date / hours / note / approvedBy / approvedAt）。`date` 存 `VARCHAR(10)` 本地日历日字符串，从根上规避 datetime→UTC 时区漂移（P13 教训），排序与月度聚合用字符串比较
- `Task` 新增 `timeLocked`（工时锁）与 `number`（业务编号）；`Workspace` 新增 `taskSeq`（发号器）；存量已完成任务迁移统一补锁

**后端**（新建 `routes/timelog.routes.ts`）
- 登记：`POST /timelogs`（日粒度、一日多条、0.25~24h、备注、默认今天）；PM/Admin 可代成员登记，普通成员代登记 403
- 修改/删除：本人或 PM/Admin；**已确认的工时不可改删**（需先驳回）；锁定任务不可改删
- 月度确认（轻审批）：`POST /timelogs/approve`（PM/Admin 按人按月批量确认/驳回），写审计 `timelog_approve` + 站内信通知成员（驳回提示可修改）
- 月度汇总：`GET /timelogs/summary`（成员排行含已确认/待确认分段、任务分布实际 vs 预估、我的周/月工时与日分布）
- 导出：`GET /timelogs/export`（exceljs 生成 xlsx，「工时明细 + 成员汇总」双 sheet；管理导出全员，成员仅自己）
- `Task.spentHours` 由 TimeLog 增删改自动重算（供偏差分析）

**前端**
- 任务详情面板新增「工时登记」区块（`TimeLogPanel`）：记录列表（待确认/已确认）、上报表单（日期 + 小时 + 备注，Enter 提交，附「昨天」快捷补录）、预估消耗进度条（超预估转琥珀）、锁定状态与管理（PM/Admin 解锁/重新锁定）
- 新页面「工时统计」（`/timelogs`，全体角色导航可见）：KPI 行（本月总工时/我的本月/我的本周/已确认）、我的每日工时柱图、成员工时排行（PM/Admin 就地确认/驳回）、任务工时分布（实际 vs 预估横条）、导出月报
- 总览页燃尽图支持口径切换：按任务数 / 按预估工时（无预估数据时给引导文案）

#### R1.2 指派体验修复（实测缺口 #2/#10/#11）

- NewTaskModal / EditTaskModal 负责人升级为真实成员选择器（默认自己）；智能详情面板可直接改派（LiquidSelect，后端记活动流 + 通知新负责人）
- 协作页对自己的「发消息」按钮禁用（title「这是你自己」）
- 看板批量「删除」改为「回收站」：新增 batch `archive` 动作（软删除可恢复、全员可用），高危硬删除仍收敛在回收站内的「彻底删除」（admin/pm + 二次确认）

#### R1.3 任务编号体系

- 创建任务与发号器 `taskSeq +1` 同事务，行锁串行化保证并发不重号；存量任务按工作区内创建顺序 `ROW_NUMBER` 回填
- 看板卡片、智能详情、编辑弹窗统一展示 `T-x`（替代 cuid）；`GET /tasks?number=` 精确筛选；「复制任务 ID」同时带编号；指派通知正文带 `[T-x] 任务标题`

#### R1.4 甘特与依赖增强

- 关键路径高亮：依赖图（blockedBy 边）按任务时长 DP 求最长链，≥2 个节点才判定为路径；链上任务条琥珀色 + 图例标注
- 条形拖拽调整日期：非里程碑任务条按住横移整体平移起止日期（天步进、拖拽实时预览、mouseup 落库 + toast）
- 甘特数据源改用 `useTasksWithDeps`（`?withDeps=true` 独立缓存），不影响看板查询

#### 附带修复

- **P12 遗留启动竞态（亮色主题）**：刷新后 `/auth/me` 未返回期间，AppContext 同步 effect 以默认深色覆盖「localStorage 已恢复的亮色」→ 亮色用户刷新闪深色且本地选择被改写。现在无真实 settings 时跳过同步（该问题同时是亮色模式 E2E 偶发失败的根因）

#### 验证

- API 冒烟 `slpm-server/scripts/r1-smoke.mjs` **27/27 通过**（编号发号与筛选、工时登记/校验/代登记权限、锁定闭环、月度确认/驳回/改删、汇总数值、批量归档、xlsx 导出、通知编号）
- E2E 新增 `e2e/r1.spec.ts` 7 用例（编号展示、详情登记工时、工时统计页、负责人下拉、自发消息禁用、批量回收站、燃尽口径切换）；全量 **25 用例（smoke 3 + full-sweep 15 + r1 7）连续两轮通过**
- 前后端 `tsc --noEmit` 零错误；生产构建通过

---

## 2026-09-07

### P13：四角色全流程实测 + 6 项缺陷修复 + 全量 E2E 回归

以 PO/PM/Dev/QA 四个角色完整走通「产品线 → 版本 → 项目 → 需求指派 → 开发推进 → QA 提 Bug → 修复闭环」，遍历除设置中心/智能分析外全部功能点，新增 15 用例全量回归（连续两轮 15/15 通过）。详见 `TEST-ISSUES.md` 与 `功能演进计划.md`。

#### 缺陷修复（后端）

- **P0 新建产品线刷新即消失**：GET /api/products 只按「工作区成员关系」推导产品列表，漏掉 `ownedProducts`——新建且尚未关联项目的产品线对负责人不可见，且 UI 无入口补救（死循环）。现列表合并负责人产品线（角色视作 admin），与 requireProductAccess 授权对齐。
- **P1 任务详情「所属项目」恒为「我的工作区」**：前端渲染旧 demo 字段 `task.project`；GET /api/tasks/:id 补 include workspace 名称，前端优先展示真实项目名。

#### 缺陷修复（前端）

- **P1 刷新后工作区选择丢失**：AppContext 同步 effect 在启动时（/auth/me 未返回）以 `user=null` 先执行 `workspaceStore.clear()`，抹掉持久化选择。现以 prevUserIdRef 区分真实登出与启动未恢复。
- **P1 时区漂移（3 处）**：datetime-local 回显直接 `ISO.slice(0,16)`（UTC 时刻），保存按本地时区解析——UTC+8 下每次编辑保存时间偏移 8 小时。新增 `lib/datetime.ts#isoToLocalInput()` 统一转换，覆盖日程编辑、任务编辑、新增任务默认截止时间。
- **P1 看板两处遮挡（1280×720 实测不可点）**：① ≤1280px 单列布局行高塌缩，右侧详情面板（z-index:2）盖住「批量/状态/优先级」工具栏；② `.board-body` 的 `height:100%` 阻止 flex 收缩，甘特图自然高度盖住看板卡片。断点收敛 1279px + 行高按内容撑开；看板 `flex:1 1 0 + min-height:220px`，甘特限高 38% 内部滚动。
- **P2 文件版本历史误判空态**：`versions.length <= 1` 导致仅 1 个归档版本时显示「当前为首个版本(v2)」并隐藏回滚入口；条件改为 `=== 0` 并修正文案。

#### 局域网访问支持

- 前端 WebSocket 开发态改为连接「提供页面的主机」:8080（原写死 `localhost:8080`，局域网机器打不开实时推送）；
- 后端 CORS/Socket.IO 来源校验改为白名单函数：生产仅 `CLIENT_ORIGIN` 列表（支持逗号分隔多来源），开发模式额外放行 localhost 与私网 IP 来源，恶意外部来源拒绝不变；
- 后端启动日志打印局域网访问地址（枚举非内部 IPv4 网卡）。

#### 测试资产

- **新增 `e2e/full-sweep.spec.ts`（15 用例）**：登录失败提示 + 忘记密码入口、⌘K 命令面板 + N 快捷键、亮色模式持久化、任务编辑/评论/回收站恢复/甘特、日程冲突预警 + ICS、知识库发布-搜索-收藏-编辑-删除、产品页四页签 + 新建版本 + 跨项目改派、角色导航差异（Dev 无产品管理/PO 有）、站内信、项目总览。API 登录注入 token 方式规避认证限流。
- 遗留问题记录与功能演进计划（工时、组织架构、项目全生命周期、领导驾驶舱等）落盘 `TEST-ISSUES.md` / `功能演进计划.md`。

---

## 2026-09-04

### P12：亮色主题（晨雾液态玻璃）+ e2e 冒烟修复

产品新增完整的亮色主题，与深色主题全局可切换、随账号持久化。1 个数据库迁移，无破坏性 API 变更。

#### 亮色主题

- **变量层整体换肤（零组件改动）**：Tailwind v4 的白色/黑色系工具类（`text-white`、`bg-white/10`、`bg-black/25`、`divide-white/10` 等 980+ 处）全部编译为 `var(--color-white)` / `var(--color-black)` 引用，`html[data-theme="light"]` 下重定义这两个变量即全站翻转语义：`text-white` 变深墨正文、白色透明玻璃变深色发丝线、黑色低透明面板底变浅面。
- **液态玻璃材质亮色版**：`liquid-glass / liquid-pill / liquid-icon-well / liquid-input / liquid-btn-ghost / frost-card` 全套晨雾白玻璃覆盖；`liquid-shell` 背景换浅色渐变光晕；滚动条、选区、`text-mute/text-soft` 同步适配；`color-scheme: light` 让原生表单控件（日期/滑块）正确渲染。
- **强调色文字可读性**：`text-emerald-300/-200/-400` 等亮档文字在白底统一压到深档（emerald 走 `var()` 跟随 accent 换色，cyan/purple 各有专属深档映射）；弹窗遮罩（`bg-black/60/70/72`）在亮色下压回半透明深色，开关滑块保持纯白。
- **持久化**：`UserSettings` 新增 `colorMode`（dark | light，默认 dark），`PUT /settings` 与登录/注册返回均携带；前端写入 `localStorage(slpm.colorMode)` + `index.html` 内联脚本提前恢复，亮色用户刷新不闪黑屏（防 FOUC）。
- **入口**：侧栏底部新增日/月图标快捷切换（乐观落库）；设置中心 → 外观主题新增「色彩模式」选择器（深色 · 午夜液态玻璃 / 亮色 · 晨雾液态玻璃）。

#### e2e 修复（遗留问题）

- 冒烟测试注册流程 100% 失败（基线即失败，与主题无关）：`PASSWORD = 'e2e1234'` 仅 7 位，被前端 `minLength={8}` 原生约束校验拦截，浏览器直接不派发 submit 事件。修复为 8 位（支持 `E2E_PASSWORD` 环境变量覆盖），3 用例全绿。

---

## 2026-08-12

### P9：深度安全加固 + 会话可吊销 + 三态体验全面接入 + 交互诚实化

本轮基于全栈安全审计与前端 UX 审计，集中修复 5 个高危越权/会话漏洞、补齐审计取证盲区，并把 P8 建好但未启用的 UI 基础设施（Skeleton/EmptyState）铺到全站，消除"加载中显示假空数据""原生 confirm 突兀""死按钮误导"等系统性体验缺陷。1 个数据库迁移，无破坏性 API 变更。

#### 一、安全加固（后端，5 高危 + 5 中危 + 2 低危）

**会话与认证**
- **H3 会话可吊销（tokenVersion）**：`User` 新增 `tokenVersion`，写入 JWT；`requireAuth` 异步比对版本号 + 用户是否存在。**重置密码后所有历史 JWT 立即失效**（解决"重置后旧 token 仍 7 天有效"的接管窗口期）；顺带修复 L6（已删除/禁用用户 JWT 未过期仍可访问）。
- **L2 重置 token 一次性**：`User` 新增 `resetNonce`，`forgot-password` 写入随机 nonce，`reset-password` 校验后清空——15 分钟窗口内重放即失效。
- **H5 密码重置审计**：重置成功写 `password_reset` 审计日志（安全敏感事件留痕）。

**越权与租户隔离**
- **H1 工作区→产品线提权**：`POST /workspaces` 指定 `productId` 时校验调用者对该产品线有写权限（system_admin / 产品负责人 / 产品下项目的 po-admin）。原实现任意用户可把工作区挂到他人产品线下变 admin，进而越权读取/修改该产品所有项目数据（租户隔离被绕过）。
- **H2 跨工作区 IDOR（依赖/父任务）**：create/update 的 `blockIds`、`parentId` 写入前校验全部属于当前工作区。原实现可引用其它租户任务，读回时泄露任务标题/状态。同时移除依赖写入的静默 `.catch`（错误不再被吞）。
- **H4 指派人校验**：create/update 的 `assigneeId` 校验是当前工作区成员（防向非成员滥发通知 + 拉取其展示资料）。
- **M1 销毁鉴权**：单任务 `DELETE` 需创建者本人或 admin/pm；批量删除需 admin/pm（原任何 dev/qa 可一键清空 200 条他人任务）。

**审计取证覆盖（H5）**：补全 `writeAudit` 埋点——任务删除（`task_delete`）、批量操作（`batch_op` 含动作/数量）、AI 配置变更（`ai_config_update`）、产品线增改（`product_create/update`）、版本增删改（`version_create/update/delete`）。原仅 login/register/成员变更有审计，破坏性操作无痕。

**其它加固**
- **M3 WebSocket presence 隔离**：`presence:init` 只推送与当前用户「共享至少一个工作区」的在线成员（原推送全系统在线用户，泄露其它租户在线状态）。
- **M2 文件版本归档事务**：上传覆盖归档 + 恢复版本改用 `$transaction`，避免半成功态导致版本历史错乱。
- **M6 文件 nosniff**：download/preview 补 `X-Content-Type-Options: nosniff`；preview 对非图片/非 PDF 强制 `attachment`（纵深防御 MIME 嗅探执行）。
- **M7 AI 错误脱敏**：`toApiError` 与流式错误不再把上游 `ECONNREFUSED`/DNS/TLS 原始 message 透传客户端（含 baseURL/拓扑），仅写服务端日志。
- **L4 限流 IPv6**：`aiLimiter` 兜底用官方 `ipKeyGenerator`，消除 express-rate-limit 的 `ERR_ERL_KEY_GEN_IPV6` 启动校验告警。

#### 二、加载/空/错误三态全面接入（UX1）

P8 建好的 `Skeleton` / `EmptyState` 此前几乎未启用——全站"加载中"显示假空数据（KPI 全 0、看板全空列），误导用户以为工作区为空。

- **KPICardsRow**：加载中显示 `SkeletonCards`（原四个 KPI 全 0）；KPI 详情空态升级为 `EmptyState` + 新建任务 CTA。
- **TaskGroupList 看板**：加载中四列显示骨架（原每列"暂无任务"假空态）。
- **AIAnalyticsPage**：新增加载骨架 + 错误态 `QueryError`（原 API 失败静默显示全 0 指标）。
- **ProjectOverviewPage**：新增错误态 + 重试（原静默全 0 健康度）。
- **ScheduleManagementPage**：日程列表加载中显示骨架（原误显"当日暂无日程"假空态）。
- **TeamCollaborationPage**：成员加载中显示 `SkeletonCards`；空态升级为 `EmptyState` + 邀请成员 CTA。
- **FileDocumentsPage**：文档空态升级为 `EmptyState` + 上传 CTA（区分"无文档"与"无匹配"）。
- **KnowledgeBasePage**：正文加载中显示骨架（原"加载中…"纯文字）；空态升级为 `EmptyState` + 发布文章 CTA。
- **AuditLogPanel**：加载骨架替代"加载中…"纯文字。

#### 三、ConfirmDialog 全站迁移（UX2）

清除剩余 5 处原生 `window.confirm()`（OS 风格白底蓝按钮，在液态玻璃界面突兀、不可自动化、不可聚焦）：
- AISmartDetailPanel 评论删除
- TeamCollaborationPage 移除成员
- ProductManagementPage 移出产品线 / 删除版本
- SettingsCenterPage 清除本地数据

全部改为 `ConfirmDialog`（danger/warning 语义 + 提交中防误关）。**全站已无原生 confirm()。**

#### 四、死按钮 / 误导性交互诚实化（UX3）
- **分享按钮**：FileDocuments 原复制标题却提示"分享链接已复制"——改为诚实文案"已复制文档标题，可粘贴到站内消息分享"。
- **知识库目录 TOC**：原 `cursor-default` 不可点击——Markdown 标题加稳定 id 锚点，TOC 项点击平滑滚动定位。
- **智能详情搜索按钮**：原只 flash 假提示"已聚焦搜索"——改为复制任务深链 `/tasks/:id`，真实可用。
- **TopBar 创建菜单**：原"快速文档/预约日程"只跳列表页——带 `?action=upload|new` 参数，对应页面 mount 后自动打开上传/创建弹窗。
- **看板批量指派**：`setAssignee` 后端已接入但 UI 缺失——批量工具条补「指派给我」按钮；"+"按钮图标从 `LayoutGrid` 改为 `Plus`。

#### 五、表单校验 + 设置诚实化（UX4）
- **日程表单**：`handleSave` 增加结束时间 > 开始时间校验（原可创建倒序日程）；去掉假默认地点"线上会议室 Alpha"（原污染每条新建日程）。
- **设置中心**：`Toggle` 增 `soon` 选项，对尚未生效的"桌面通知""两步验证 (2FA)""界面密度"禁用开关 + 标"即将推出"，避免用户以为按钮坏了。

#### 影响文件
- **后端（11）**：`schema.prisma` + 迁移 `20260812120000_p9_tokenversion_resetnonce`；`jwt.ts` `auth.ts(middleware)` `auth.routes.ts` `workspace.routes.ts` `task.routes.ts` `file.routes.ts` `ws.ts` `ai.routes.ts` `product.routes.ts` `product-version.routes.ts` `rateLimit.ts`
- **前端新增/重构**：`Markdown.tsx`（导出 `headingSlug`）；其余为页面/组件增补加载态、空态、确认弹窗、参数解析
- **前端页面/组件（12）**：`KPICardsRow` `TaskGroupList` `AIAnalyticsPage` `ProjectOverviewPage` `ScheduleManagementPage` `TeamCollaborationPage` `FileDocumentsPage` `KnowledgeBasePage` `AuditLogPanel` `AISmartDetailPanel` `ProductManagementPage` `SettingsCenterPage` `TopBar`

**验证**：前后端 tsc 零错误；后端生产构建通过；前端生产构建通过；API 安全冒烟 21/24 通过（3 项为测试用户非 system_admin 无法读全局审计的预期 403，审计写入经 workspace 作用域验证存在 `batch_op`/`task_delete`/`password_reset`）。

---

## 2026-08-11

### P8：安全加固 + 交互/视觉体验大升级 + 全局命令面板

本轮基于全栈安全审计与前端 UX/视觉审计，集中修复高危漏洞、崩溃 Bug 与体验缺陷，并补齐命令面板等标志性能力。无数据库迁移、无破坏性 API 变更。

#### 一、安全加固（后端，11 项）
- **H1 头像存储型 XSS**：头像上传 `fileFilter` 增 mimetype↔扩展名白名单一致性校验；落盘扩展名强制由 mimetype 推导（忽略客户端 `.html`）；读取端按扩展名固定 `Content-Type` + `nosniff` + `inline`（纵深防御）。
- **M2 安全响应头**：引入 `helmet`（CSP 关闭、CORP 允许跨域加载头像/文件），补齐 `X-Content-Type-Options` / `X-Frame-Options` 等。
- **MH1 审计日志 IDOR**：工作区视图忽略 `workspaceId` 查询参数覆盖，强制锁定为已鉴权 header 值，防跨工作区越权读取。
- **MH2 AI 成本 DoS**：新增 `aiLimiter`（每用户每分钟 10 次，按 JWT sub 而非 IP 计），挂到 `/api/ai/suggest` 与 `/api/ai/suggest/stream`。
- **MH3 WebSocket 接受 reset token**：WS 认证中间件拒绝 `purpose=reset` 的 token，与 HTTP `requireAuth` 保持一致。
- **H2 首注册静默提权**：`ensureSystemAdmin` 失败改为 fail-fast（拒绝启动），杜绝"无管理员启动 → 首注册者得 system_admin"后门。
- **M5 JWT 算法未钉**：`jwt.verify` 显式钉 `algorithms: ['HS256']`。
- **L2 文章越权**：DELETE 限作者本人或 admin/pm；置顶限 admin/pm。
- 维持不变：SQL 注入（全参数化）、mass-assignment（手工字段）、路径穿越（uuid + sendFile）、AI Key AES-256-GCM 加密脱敏均确认无问题。

#### 二、UI 基础设施（新增 4 组件 + 重构 2 组件）
- **`ConfirmDialog`**（新）：统一二次确认弹窗，替代全站原生 `confirm()/alert()`，支持 danger/warning/info 三语义 + 提交中防误关。
- **`Toast` 重构**（原仅 success 绿色）：新增 error/warning/info 四变体 + 启发式自动着色（历史 `show(msg)` 调用零改动即获正确反馈）；修复计时 bug（连续 show 互踩 timer）；支持堆叠（最多 4 条）+ 手动关闭。
- **`Skeleton` / `SkeletonRows` / `SkeletonCards`**（新）：统一骨架屏加载态，区分"加载中"与"真空数据"。
- **`EmptyState`**（新）：统一空态组件（液态玻璃插画 + 明确主 CTA），替代一行灰字。
- **`LiquidModal` 升级**：焦点陷阱（Tab 循环）、`aria-labelledby`、打开自动聚焦/关闭归还焦点、`closeOnOverlayClick` + `blockCloseWhileSubmitting` 开关。
- **`GlassCard` 升级**：interactive 卡片自动加 `role/tabIndex/onKeyDown`，键盘可达（Enter/Space 触发）。
- **`StatusBadge` 重构**：配色判断从脆弱的中文字面量严格相等改为归一化匹配（兼容繁简/空格/英文）。

#### 三、交互逻辑修复（7 项）
- **FileDocumentsPage Hooks 崩溃**（高危）：条件 return 移到所有 Hook 之后，修复"错误态→成功态切换时 React Hooks 顺序变化导致白屏"。
- **看板丢失"测试验证"阶段**：`TaskGroupList` phases 补全第 4 列（含配色），该阶段任务不再隐身。
- **删除二次确认**：文件删除 / 日程删除 / 任务批量删除 全部接入 `ConfirmDialog`，消除"点删即删"误删风险。
- **通知数字徽章 + 铃铛抖动**：未读数从 1.5px 小点升级为数字徽章（>99 显示 99+），新通知到达时铃铛 shake 动画。
- **操作后高亮反馈**：拖拽改阶段后目标任务闪现 emerald 边框，帮用户在长列表定位。
- **密码可见性切换 + 强度指示器**：登录页/重置页加 👁 切换；重置页加实时强度条（弱/中/强）。
- **KPI 卡点击导航**：总览页 KPI 卡从"点击只弹 Toast"改为跳转对应页面 + hover 箭头提示。

#### 四、视觉打磨（6 项）
- **燃尽图拉伸变形**：`preserveAspectRatio="none"` → `xMidYMid meet`，圆点保持正圆。
- **Q2 硬编码**：总览页旋转环改为动态当前季度（`Q${月/3+1}`）。
- **假主题/语言按钮**：设置中心"时区/界面语言"标注"即将推出"，避免用户以为按钮失灵。
- **暗色原生控件统一**：全局 `color-scheme: dark`；`type="range"` 新增 `.liquid-range` 液态滑块样式（emerald 渐变 thumb + 光晕）。
- **总览页骨架加载**：任务加载期间显示 SkeletonCards 而非全 0 KPI。
- **快捷键清单**：设置中心快捷键说明补全并标注已绑定（⌘K/N/Esc/?/）。

#### 五、全局命令面板 + 键盘快捷键（新功能）
- **`CommandPalette`**（新组件）：⌘K / Ctrl+K 唤起，支持页面跳转 + 新建任务等操作一键直达；模糊搜索（标题+关键词）；↑↓ 选择 + Enter 执行 + Esc 关闭；分组展示（导航/操作）。
- **键盘快捷键体系**：`⌘K` 命令面板、`N` 新建任务、`/` 聚焦搜索、`Esc` 关闭、`?` 备选打开面板；输入框内不触发单字符快捷键。
- 原 TopBar 的 ⌘K 弱实现（仅聚焦搜索）已移除，改为命令面板接管。

#### 影响文件
- 后端（8）：`auth.routes.ts` `server.ts` `ws.ts` `jwt.ts` `audit.routes.ts` `rateLimit.ts` `ai.routes.ts` `article.routes.ts`；新增依赖 `helmet`
- 前端新增（4）：`ui/ConfirmDialog.tsx` `ui/Skeleton.tsx` `ui/EmptyState.tsx` `ui/CommandPalette.tsx`
- 前端重构（3）：`ui/Toast.tsx` `ui/LiquidModal.tsx` `ui/StatusBadge.tsx` `ui/GlassCard.tsx`
- 前端页面/组件（9）：`FileDocumentsPage` `TaskGroupList` `ScheduleManagementPage` `TopBar` `LoginPage` `ResetPasswordPage` `ProjectOverviewPage` `SettingsCenterPage` `App.tsx`；`index.css`（+range 样式/color-scheme/sweep 关键帧）

---

## 2026-08-05（续）

### P6：标签库 + 任务清单 + 审计日志 + 批量操作 + 多项体验增强

**数据模型（1 迁移，3 新表）**
- 新增 `Tag` 模型（工作区级标签库：name + color + 唯一约束 `[workspaceId, name]`）
- 新增 `TaskChecklistItem` 模型（任务清单子项：content + done + order）
- 新增 `AuditLog` 模型（系统级操作审计：actorId + action + target + ip + userAgent + metadata）

**P6-A：标签管理系统**
- 后端 `tag.routes.ts`：标签 CRUD（创建/列表/重命名/改色/删除）；重命名与删除级联更新所有任务的 `tags` 数组（事务）
- 后端 `task.routes.ts`：列表查询支持 `?tag=` 筛选（PG 数组 `has` 操作符）
- 前端 `TagPicker`（任务表单内）：已有标签点选 + 自定义新标签；彩色 chip 展示
- 前端 `TagManageModal`：标签库管理弹窗（颜色色板 9 色、内联重命名/改色/删除）
- 前端 `NewTaskModal` / `EditTaskModal`：标签输入从逗号分隔文本框升级为 TagPicker
- 前端 `TaskGroupList`：看板工具栏新增**标签筛选下拉**；任务卡片显示**标签 chip**（最多 4 个 + 折叠计数）
- 前端 `lib/tagColors.ts`：颜色 → Tailwind 类映射集中管理

**P6-B：任务清单 / Checklist**
- 后端 `task.routes.ts`：checklist CRUD（GET/POST 列表与创建；PATCH/DELETE 单项）
- 前端 `TaskChecklist` 组件：可勾选子项列表 + **完成度进度条**（SVG 渐变）+ 双击编辑 + 增删
- 集成到 `AISmartDetailPanel`（活动流之上）

**P6-C：审计日志系统**
- 后端 `lib/audit.ts`：`writeAudit()` 辅助（best-effort，记录 IP/UA，失败不影响主流程）
- 后端 `audit.routes.ts`：`GET /api/audit?scope=global|workspace`（全局仅 system_admin；工作区需 admin/pm）
- 审计埋点：登录（login）、注册（register）、邀请成员（member_invite）、改角色（role_change）、移除成员（member_remove）
- 前端 `AuditLogPanel`：设置中心新增「审计日志」Tab；动作徽章着色（13 种动作）+ 类型筛选 + 全局/工作区视图切换
- 前端 `useAuditLogs` hook

**P6-D：任务批量操作**
- 后端 `task.routes.ts`：`POST /api/tasks/batch`（setStatus/setPriority/setAssignee/setPhase/delete；限 200 条；越权指派拦截）
- 前端 `TaskGroupList`：**批量选择模式**（多选 + 全选/取消全选）+ 批量操作工具条（完成/进行中/高优/删除）

**P6-E：10 项功能完善补全**
- **E1 任务详情独立路由**：`/tasks/:id`（后端 `GET /api/tasks/:id` 含依赖关系；前端 `TaskDetailPage` 复用详情面板；通知 deep-link 升级为精确跳转）
- **E2 评论编辑/删除**：后端 PATCH/DELETE `/tasks/:taskId/comments/:commentId`（作者可编辑；作者或 admin/pm 可删除）；前端评论 hover 显示编辑/删除按钮 + 内联编辑
- **E3 任务筛选 URL 持久化**：TaskGroupList 的 tab/status/tag 筛选同步到 URL query（刷新/分享链接保持筛选）
- **E4 通知中心增强**：未读优先排序 + 类型筛选（@提及/指派/系统）下拉
- **E5 日程导出 ICS**：当前月份日程一键导出为 `.ics`（兼容 Outlook/Apple/Google 日历，含 UID/时间/地点/参会人）
- **E6 知识库 Markdown 渲染**：零依赖轻量 Markdown 渲染器（标题/列表/代码/引用/链接/粗体）+ 自动提取标题目录
- **E7 文件视图切换**：网格/列表视图切换（localStorage 持久化偏好）
- **E8 看板 WIP 限制提示**：阶段组进行中任务超阈值（>6）显示琥珀色警示徽章
- **E9 头像 fallback 统一**：`Avatar` 组件统一处理「图片路径 vs 首字母」+ 加载失败回退 + 在线绿点（评论/活动流/审计日志全部替换）
- **E10 全局校验**：前后端 tsc 零错误；全流程 API 冒烟通过

**验证**：前后端 tsc 零错误；API 全流程冒烟通过（标签创建+筛选、任务单查、checklist 增删改、评论编辑删除、批量操作 affected=2、审计权限 403 拦截、ICS 导出）。

### P4-2（续）：忘记密码 + 在线状态 + Playwright E2E 冒烟套件

### P4-2（续）：忘记密码 + 在线状态 + Playwright E2E 冒烟套件

**后端**
- `auth.routes.ts`：新增 `POST /api/auth/forgot-password`（生成 15 分钟有效重置 token；防枚举——用户不存在也返回 ok；开发环境响应带 `devResetUrl` 重置链接并打印到控制台）+ `POST /api/auth/reset-password`（校验 token purpose + 更新密码）
- `lib/jwt.ts`：signToken 支持自定义有效期；JwtPayload 加 `purpose: 'reset'`
- `lib/ws.ts`：**在线状态（presence）**——连接/断开维护在线集合（多标签页计数防误删），上线/下线广播 `presence` 事件到所在工作区房间，新连接推送 `presence:init` 当前在线列表
- `workspace.routes.ts`：新增 `GET /api/workspaces/:id/online`（当前在线成员 userId 列表）

**前端**
- `LoginPage.tsx`：新增「忘记密码？」入口 → 邮箱提交 → 显示重置结果（开发模式展示重置链接）
- 新建 `pages/ResetPasswordPage.tsx`（`/reset-password?token=xxx`，免登录路由）：新密码 + 确认 + 提交 → 成功跳登录
- `TeamCollaborationPage.tsx`：成员卡片**在线绿点**（useWorkspaceOnline 快照 + WebSocket presence 实时更新）
- **修复 WebSocket 连接 bug**：`lib/socket.ts` 原先用 `VITE_API_BASE_URL=/api` 作 socket.io 地址导致连接失败（P1-6 遗留）——改为开发直连 `http://localhost:8080`、生产同源、`VITE_WS_URL` 可覆盖
- `queries.ts`：新增 useWorkspaceOnline

**E2E 测试套件（新）**
- 根目录新增 Playwright：`playwright.config.ts` + `e2e/smoke.spec.ts`（3 个冒烟用例：注册→建任务→看板可见、注册→建日程→列表可见、注册→设置页渲染），每个测试独立注册唯一账号
- `npm run test:e2e` / `test:e2e:headed`；chromium 已安装；`.gitignore` 忽略 test-results/playwright-report

**验证**：3/3 E2E 冒烟通过；忘记密码全流程（API + 浏览器 UI）通过；跨用户在线绿点（双标签页互见）通过；前后端 tsc 零错误。测试数据已清理。

### P4-2（续）：产品线深化 —— 路线图 + 需求池 + 跨项目指派 + Release Notes

**数据模型（1 迁移）**
- ProductVersion 加 `releaseNotes String @default("")`（发布说明）

**后端**
- `product-version.routes.ts`：create/update/GET 均支持 `releaseNotes`
- `product-dashboard.routes.ts`：新增 `PATCH /api/products/:id/tasks/:taskId` 产品级任务更新——跨项目指派负责人（目标必须是产品内成员，否则 400）/ 调整版本 / 状态 / 阶段 / 优先级；权限 = 产品级 po/admin 或任务所属工作区成员；指派变更走 notifyAssignment 通知

**前端**
- `ProductManagementPage.tsx` 从 3 Tab 扩展为 **5 Tab**：
  - **需求池（Backlog）**：未关联版本的需求列表，每条可「分配版本 / 指派负责人」下拉（真实 API）
  - **路线图（Roadmap）**：按版本开始/发布日期排布的横向时间轴（自动窗口缩放、状态着色、点击版本条查看需求）
  - 版本管理：版本卡片展示「📝 发布说明」（多行）
  - 任务详情弹窗：产品经理可跨项目指派负责人 / 分配版本 / 改状态（三个下拉，真实 API）
- `queries.ts`：新增 useUpdateProductTask

**验证**：前后端 tsc 零错误；API 冒烟通过（跨项目指派/排期到版本/非法指派 400 拦截）；浏览器 E2E 通过（5 Tab 渲染、需求池排期、路线图时间轴、发布说明展示）。测试数据已清理。

### P4-2：看板拖拽 + 任务工时/燃尽图 + 日程冲突预警 + 通知偏好

**数据模型（1 迁移，1 新字段 + 3 设置字段）**
- Task 加 `estimatedHours Float?`（预估工时，小时）
- UserSettings 加 `notifyMention` / `notifyAssign` / `notifyDeadline`（通知偏好，默认全开）

**后端**
- `task.routes.ts`：create/update 支持 `estimatedHours`（0-10000，可空）；活动流 FIELD_LABELS 加「预估工时」
- `settings.routes.ts`：GET/PUT 支持通知偏好三字段（upsert 兼容旧记录）
- `notify.ts`：`filterBySetting()` —— 发通知前按收件人的 UserSettings 过滤（关闭 @提及/指派通知的成员不打扰；记录缺失视为开启）
- `schedule.routes.ts`：`findConflicts()` —— 创建/编辑日程时检测同工作区时间重叠（同主办或参会人姓名交集，排除自身），响应带 `conflicts[]`

**前端**
- `TaskGroupList.tsx`：**看板拖拽改阶段**（HTML5 drag & drop，拖到目标阶段组即 PATCH phase，拖拽中高亮 + 源卡半透明）；阶段组头显示**预估工时小计**（如 `12h`）；任务行显示单任务工时
- `NewTaskModal.tsx` / `EditTaskModal.tsx`：预估工时输入（number，step 0.5）
- `ProjectOverviewPage.tsx`：新增**进度燃尽图**（健康 tab，SVG 曲线：按截止日期排序的剩余任务曲线 vs 理想直线，已完成/未完成/理想进度图例）
- `ScheduleManagementPage.tsx`：创建/编辑日程后若有冲突 → toast 预警（显示首个冲突日程）
- `SettingsCenterPage.tsx`：通知偏好三开关真实持久化（乐观更新 + 失败提示），其余偏好标注本地

**验证**：前后端 tsc 零错误；API 冒烟通过（工时创建/更新、通知偏好持久化、日程冲突创建/编辑检测含自身排除）；浏览器 E2E 通过（工时显示与组小计、燃尽图空态与曲线、设置页开关→后端闭环）。拖拽交互代码已实现（IAB 无法合成 HTML5 DnD 手势，逻辑审查 + 后端 PATCH 验证）。测试数据已清理。

### P4-1：演示残留清理 + 系统初始化（超级管理员 / 种子数据）

**后端**
- `auth.routes.ts`：新增 `PATCH /api/auth/me`（更新显示名称/职位）+ `POST /api/auth/avatar`（multer 头像上传，2MB 限制，存 `uploads/avatars/`）+ `GET /api/auth/avatar/:file`（静态访问，防路径穿越）
- 新增 `lib/seed.ts`：
  - `ensureSystemAdmin()` —— 服务启动时若不存在 system_admin 自动创建（优先读 .env 的 `INITIAL_ADMIN_EMAIL/INITIAL_ADMIN_PASSWORD`，未配置则随机生成密码打印到控制台供安装人员使用）
  - `seedDemoForUser()` —— 首个用户注册时自动创建「演示项目」工作区（示例任务覆盖四阶段 + 里程碑 + 甘特起始日、示例日程、知识库文章、欢迎通知），作为新装教程指引
  - `seedDemoManual()` —— `npm run seed:demo` 手动为存量库创建演示账号（demo@slpm.local / demo1234）
- `notification.routes.ts`：新增 `POST /api/notifications/send`（成员间真实站内信，需工作区上下文，收件人必须是成员，WebSocket 实时推送）
- `server.ts`：启动引导改为 async bootstrap（先 ensureSystemAdmin 再监听端口）

**前端（纯前端假数据全部去除）**
- `TopBar.tsx`：**站内信假弹窗删除**；搜索升级为**跨模块搜索**（任务/文件/知识库文章/成员，分组展示，点击跳转对应模块）；**⌘K / Ctrl+K 聚焦搜索框**（真实快捷键）；快捷菜单「预约日程」改为真实跳转
- `Sidebar.tsx`：个人资料「保存」接真实 API（PATCH /auth/me + refreshUser）；**真实头像上传**（预览 + POST /auth/avatar）；侧栏头像显示真实图片
- `AIAnalyticsPage.tsx` 全面真实化：
  - 默认建议/风险改为**规则推导**（延期任务→高风险、3 天内截止→中风险、评审积压/负荷不均→建议；AI 重算后仍用真实 LLM 输出）
  - KPI 改为真实聚合（完成率/进行中/延期/瓶颈阶段），删除「演示」标注
  - 吞吐趋势 = **按任务创建日期分桶的真实计数**（7d 每日 / 30d 每 3 天 / Q2 按周）
  - 「导出」= **真实 CSV 下载**（带 BOM 支持 Excel 中文）
  - 「创建跟进任务」= 真实创建任务；「发送协同提醒」= 真实站内信
- `ProjectOverviewPage.tsx`：删除假 KPI「研发代码提交」改为「进行中任务」；风险清单改为**真实任务自动识别**（延期/临期，点击创建真实跟进任务）；删除「订阅进度」假按钮与演示标注
- `TaskManagementPage.tsx`：删除硬编码 **CoverFlowDeck 假卡片墙**（及 DocPreviewModal），替换为 `RecentFilesPanel`（真实文件列表 + 空态引导）
- `TeamCollaborationPage.tsx`：发消息 = **真实站内信**（POST /notifications/send）；负荷饱和度改为真实归一化计算（在办数相对最高者），删除 ×10% 演示公式
- `SettingsCenterPage.tsx`：账号页真实头像上传 + 资料真保存（从真实用户初始化）；删除假会话/设备列表、假通知渠道切换（标注站内信已启用/其他未接入）；「清理缓存」= 真实清 TanStack 缓存、「立即同步」= 真实全量重拉、「导出」= 真实任务 CSV；删除假「AI 模型与推理」面板；「清空本地演示数据」改为「清除本地数据并退出」（真实 localStorage.clear + logout）
- `AISmartDetailPanel.tsx`：「标记延期」= 真实调 API 更新状态
- `types/index.ts`：删除 CardDeckItem 假类型；TaskItem 加 createdAt（吞吐聚合用）

**验证**：前后端 tsc 零错误；API 冒烟通过（资料更新/头像上传/静态访问/非法类型 400/路径穿越 400/站内信）；浏览器 E2E 通过（跨模块搜索、AI 页真实化、最近归档面板、无任何演示残留）；测试数据已清理。

### P3：产品线 + 版本管理 + 产品经理跨项目视图

**数据模型（2 迁移，2 新表 + 3 新字段）**
- 新增 `Product` 模型（id / name / slug / description / **ownerId** 产品负责人，创建者自动拥有产品级管理权）
- 新增 `ProductVersion` 模型（productId / name / description / status[planning|in_progress|released|archived] / startDate / releaseDate / order；`@@unique([productId, name])` 防重名）
- Workspace 加 `productId`（可空外键，兼容独立工作区；onDelete: SetNull）
- Task 加 `productVersionId`（可空外键，任务可关联产品版本；onDelete: SetNull）

**后端**
- 新建 `middleware/product.ts`：`requireProductAccess`（从 URL `:id` 取产品，校验用户至少是产品下任一工作区成员，注入 `req.product{productId, workspaceIds, role}`；产品负责人/任一关联工作区 po/admin 拥有写权限）+ `requireProductRole`
- 新建 `routes/product.routes.ts`：`GET /products`（用户可访问产品列表，含工作区/版本计数与最高角色）、`POST /products`（system_admin 或任一工作区 admin）、`GET/PATCH /products/:id`、`POST /products/:id/workspaces`（关联项目，需 po/admin + 目标工作区 admin，防重复归属）、`DELETE /products/:id/workspaces/:wsId`（取消关联）
- 新建 `routes/product-version.routes.ts`：版本 CRUD（`GET/POST /products/:id/versions`、`PATCH/DELETE /products/:id/versions/:vid`，重名 409，列表附任务数）
- 新建 `routes/product-dashboard.routes.ts`：跨工作区聚合（po/admin 看全产品数据，其他角色只看自己所属工作区）——`GET /products/:id/tasks`（status/phase/workspaceId/versionId/assignedToMe 筛选 + 附所属项目/版本）、`GET /products/:id/members`（跨区成员去重取最高角色 + 任务计数/延期数）、`GET /products/:id/stats`（KPI 按工作区分列 + 版本分布）
- `workspace.routes.ts`：WS_ROLES 加 `'po'`；workspaces 列表与创建支持 `productId`
- `task.routes.ts`：create/update 支持 `productVersionId`；活动流 FIELD_LABELS 加「产品版本」
- `auth.routes.ts`：`/auth/me` 的 workspaces 返回 `productId`（前端据此判断任务表单是否显示版本选择器）

**前端**
- `types/index.ts`：WsRole 加 `'po'`；NavTab 加 `'product'`；新增 Product / ProductDetail / ProductVersion / ProductTaskItem / ProductMemberSummary / ProductStats 类型
- `roleConfig.ts`：新增 po 角色（产品经理，着陆页 `product`，navOrder 产品管理置顶）
- 新建 `pages/ProductManagementPage.tsx` 三 Tab：
  - **需求总览**：跨项目 KPI 卡（总数/完成率/延期/里程碑）+ 按项目分列完成进度 + 跨项目需求列表（项目/版本/状态/阶段筛选，点击查看详情并可"在工作区打开"）
  - **版本管理**：纵向时间线（状态徽章/起止日期/需求数/完成进度条），新建/编辑/删除版本，点击查看版本内需求
  - **团队视图**：跨项目成员负荷柱状图（已完成/进行中分段色 + 角色徽章 + 所属项目徽章）
- `Sidebar.tsx`：产品线选择器（localStorage 持久化）+ 新建产品线入口；po/admin 时「产品管理」导航置顶显示
- `AppContext.tsx`：products / currentProduct / setCurrentProduct 状态（产品列表来自 `/products`）
- `queries.ts`：新增 11 个 hooks（useProducts / useCreateProduct / useUpdateProduct / useProductDetail / useLinkWorkspace / useUnlinkWorkspace / useProductVersions / useCreateProductVersion / useUpdateProductVersion / useDeleteProductVersion / useProductTasks / useProductMembers / useProductStats）
- `api.ts`：新增 productStore（`slpm_product`）
- `NewTaskModal.tsx` / `EditTaskModal.tsx`：当前工作区归属产品线且存在版本时显示「所属版本」下拉
- `App.tsx`：注册 `/product` 路由 + Tab 映射 + 页面标题

**验证**：API 全流程冒烟测试通过（建产品 → 关联项目 → 建版本 → 跨区建带版本任务 → 聚合统计 → 越权 403）；浏览器 E2E 通过（三 Tab 渲染、版本创建中文正常、任务表单版本选择器、版本统计闭环）；前后端 tsc 零错误。12 个迁移全部应用。

### P1-6：甘特图 + 任务依赖 + WebSocket 实时推送 + 文件版本历史

**数据模型（1 迁移，3 新字段 + 2 新表）**
- Task 加 `parentId`（自引用 FK，子任务层级）、`startDate`（甘特起日）、`milestone`（里程碑标记）
- Task 加反向关系 `children[]` / `blockedBy[]` / `blocks[]`
- 新增 `TaskDependency` 模型（taskId / dependsOnTaskId 阻塞依赖，唯一约束防重复）
- FileRecord 加 `currentVersion` + 反向 `versions[]`
- 新增 `FileVersion` 模型（fileId / version / originalName / mimeType / size / storagePath）

**后端**
- `task.routes.ts`：create/update schema 加 parentId / startDate / milestone / blockIds；GET 加 `?withDeps=true` 返回父子/阻塞关系
- `file.routes.ts`：上传同名文件自动归档旧版本（匹配规则：workspace + uploader + originalName）；新增 `GET /:id/versions` 版本历史 + `POST /:id/restore/:versionId` 回滚
- 新建 `lib/ws.ts`：socket.io 封装（JWT 认证、workspace 房间管理、emitToUser / emitToWorkspace）
- `server.ts`：`http.createServer(app)` 替代 `app.listen` + socket.io 挂载
- `lib/notify.ts`：通知创建后 emit WebSocket 事件（实时推送，替代轮询）

**前端**
- `ProjectTimeline.tsx` **完全重写**：从硬编码静态数组改为 useTasks() 数据驱动甘特图，自动缩放日期窗口，里程碑菱形标记 + 任务条
- `queries.ts`：加 useFileVersions / useRestoreFileVersion；useUnreadNotificationCount 移除 30s 轮询
- 新建 `lib/socket.ts`：socket.io-client 封装（connect / disconnect / onNotification）
- `AuthContext.tsx`：登录时连接 WebSocket + 收到通知时 invalidate queries
- `TaskManagementPage.tsx`：onSelectTask 改为 task.id 精确匹配

**新增 npm 包**：`socket.io`（后端）+ `socket.io-client`（前端）

### P1-5：文件预览 / 重命名 + AI 流式 + Token 统计 + 团队页增强

**数据模型**
- 新增 `AiUsageRecord` 模型（userId / workspaceId / endpoint / promptTokens / completionTokens / totalTokens）

**后端**
- `file.routes.ts`：加 `GET /:id/preview`（内联预览，Content-Disposition: inline + fs.createReadStream 管道）；加 `PATCH /:id`（重命名，更新 title 保留 originalName）
- `ai.routes.ts`：加 `POST /suggest/stream`（SSE 流式，stream_options: include_usage）；加 `GET /usage`（近 30 天聚合）；callChatCompletion 返回 usage；suggest/test 记录 AiUsageRecord
- 新增 `callChatCompletionStream` 辅助（fetch ReadableStream + SSE 解析 + client close abort）

**前端**
- `FileDocumentsPage.tsx`：预览弹窗按 mimeType 分支（image → img，pdf → iframe，else → 元数据）；重命名菜单项启用 + PATCH hook；blob URL lazy fetch
- `AISmartDetailPanel.tsx`：fetchAi 改用 streamAiSuggest（逐 token 按行切分增量渲染，AbortController 管理）
- `SettingsCenterPage.tsx`：假配额卡片替换为真实 AiUsageSummary（30 天总量 + 迷你柱图）
- `TeamCollaborationPage.tsx`：成员卡片"负荷饱和度"改为"已完成 N"

### P1-4：真实 AI 接入（系统级配置 + 任务智能建议）

**数据模型**
- 新增 `SystemConfig` 模型（全局单例，存 AI baseURL / 加密 Key / model / temperature）
- User.role 扩展 `system_admin` 值（首个注册用户自动获得）

**后端**
- 新建 `lib/crypto.ts`：AES-256-GCM 加密工具（AI_ENCRYPTION_KEY scrypt 派生）
- 新建 `middleware/admin.ts`：requireSystemAdmin（查 DB 校验 User.role）
- 新建 `routes/ai.routes.ts`：GET/PUT `/ai/config`（仅 system_admin，GET 返回掩码不暴露明文 key）；POST `/ai/test`（连通性测试）；POST `/ai/suggest`（OpenAI 兼容 chat/completions 代理，30s 超时，JSON 容错解析）
- `auth.routes.ts`：register 首用户自动 system_admin
- `config/env.ts`：加 `aiEncryptionKey`（强制 required）

**前端**
- `SettingsCenterPage.tsx`：AI 标签加「AI 服务配置（管理员）」卡片（baseURL / Key / model / 温度 + 保存 + 测试连通性），非管理员看提示
- `AISmartDetailPanel.tsx`：移除写死建议数组 + 假置信度 `(92-i*7)%`，改为点"查看建议详情"触发真实 useAiSuggest
- `AIAnalyticsPage.tsx`：「立即重算」从 setTimeout 假调用改为真实 AI

### P1-3：真实文件上传（multer + 本地磁盘）

**数据模型**
- 新增 `FileRecord` 模型（title / originalName / mimeType / size / storagePath / category / tags / uploaderId / workspaceId）

**后端**
- 安装 `multer@2.x` + `@types/multer`
- 新建 `routes/file.routes.ts`：multer diskStorage 上传（20MB 限制，存 `uploads/<workspaceId>/<uuid>.<ext>`）；GET 列表；GET `/id/download`（鉴权后 res.download）；DELETE（DB + 磁盘文件）
- `config/env.ts`：加 `uploadDir`（默认 uploads）
- `server.ts`：启动时 mkdirSync 建上传根目录
- `.gitignore`：加 `uploads/`

**前端**
- `FileDocumentsPage.tsx`：接真实 API，上传弹窗改为真实 `<input type=file>` + multipart FormData；下载改 blob 流；删除改真 API
- `AppContext.tsx`：移除 `initialFiles` 硬编码 + `files` state + `addFile` 死代码
- `TopBar.tsx`：快速文档改为跳转 `/files`

### P1-4（站内通知系统）

**数据模型**
- 新增 `Notification` 模型（userId / workspaceId / type: mention|assign|system / title / body / taskId / read）

**后端**
- 新建 `lib/notify.ts`：notifyMentions（评论 @某人）+ notifyAssignment（任务指派变更）
- 新建 `routes/notification.routes.ts`：GET 列表 / GET 未读数 / PATCH 已读 / POST 全部已读 / DELETE 清除已读
- `task.routes.ts`：评论 @提及 + 任务指派变更触发通知（fire-and-forget）

**前端**
- `TopBar.tsx`：铃铛按钮 + 未读红点 + NotificationsModal
- 新建 `NotificationsModal.tsx`：通知列表 + 点击跳转任务 + 全部已读 / 清除已读
- 30s 短轮询拉取未读数（P1-6 改为 WebSocket）

### P1-3（知识库持久化 + 团队成员真实化）

**数据模型**
- 新增 `KnowledgeArticle` 模型（title / content / category / authorId / workspaceId / views / favoritedBy）

**前端**
- `KnowledgeBasePage.tsx`：接真实 API（发布/列表/收藏/搜索/分类）
- `TeamCollaborationPage.tsx`：成员列表改用 useWorkspaceMembers（替代硬编码）；邀请/移除/改角色接真实 API；按 currentRole 禁用邀请按钮

---

## 2026-08-03

### P1-2：多工作区 + RBAC（管理员/成员两档）

**数据模型（2 迁移）**
- 新增 `Workspace` 模型（name / slug）+ `WorkspaceMember` 模型（workspaceId / userId / role: admin|member，唯一约束）
- Task / ScheduleEvent 加 `workspaceId`（先 nullable 迁移 → backfill 旧数据 → 再 NOT NULL 迁移）
- 新建 `prisma/db_scripts/backfill_workspaces.ts`：为 12 个旧用户各建默认工作区 + admin 成员记录，9 个任务 + 3 个日程归属，残留 NULL = 0

**后端**
- 新建 `middleware/workspace.ts`：requireWorkspace（读 `X-Workspace-Id` header + 校验成员资格 + 挂 `req.workspace = {id, role}`）+ requireRole(...roles) 工厂
- `task.routes.ts` / `schedule.routes.ts`：17 处 `ownerId` 过滤改 `workspaceId`，全部路由加 requireWorkspace
- 新建 `routes/workspace.routes.ts`：工作区 CRUD + 成员管理（邀请/改角色/移除，仅 admin）
- `auth.routes.ts`：register 事务建默认工作区 + admin 成员；publicUser 返回 workspaces 列表

**前端**
- `api.ts`：axios 拦截器自动注入 `X-Workspace-Id` + workspaceStore
- `AppContext.tsx`：移除硬编码工作区数组，改从 user.workspaces 派生 + currentRole 暴露
- `Sidebar.tsx`：switcher 改用 context，下拉显示真实工作区 + admin 标签
- `AuthContext.tsx`：加 refreshUser（新建工作区后刷新）
- `TeamCollaborationPage.tsx`：邀请按钮按 currentRole 禁用

### P1-1：任务评论 + 活动流

**数据模型**
- 新增 `TaskComment` 模型（taskId / authorId / body / mentions）+ `TaskActivity` 模型（taskId / actorId / action / detail）
- 全部用 onDelete: Cascade（任务删除时级联清理）

**后端**
- `task.routes.ts`：create/update/complete 自动写活动记录；update 精确生成变更文案（如「优先级：中 → 高」）
- 新增 3 个 handler：GET/POST `/:taskId/comments`、GET `/:taskId/activity`（评论+变更合并，时间倒序）
- 评论 @姓名 解析 → mentions 数组（parseMentions 辅助）

**前端**
- `AISmartDetailPanel.tsx`：详情面板插入「活动流」+「评论」section，含 @姓名 高亮、相对时间、Enter 发送

### P0：设置持久化 + 总览/分析页真实数据改造

**后端**
- 新建 `routes/settings.routes.ts`：GET/PUT `/api/settings`（zod 校验 accentColor / glassBlur / enableConfetti，upsert 落库）
- `auth.routes.ts`：publicUser 返回 settings；login/me include settings
- `server.ts`：挂载 settings 路由

**前端**
- `AppContext.tsx`：三个 useState 初始值改读 user.settings；新增 updateSettings（乐观更新 + PUT 落库）；新增 applyThemeToDOM（解决"刷新后状态恢复但 UI 不变"）
- `SettingsCenterPage.tsx`：保存按钮改为真持久化
- `NewTaskModal.tsx` / `AISmartDetailPanel.tsx`：confetti 开关真正生效
- 新建 `lib/aggregations.ts`：computeOverview / computeFunnel / computeMemberLoad 纯函数
- `ProjectOverviewPage.tsx` / `AIAnalyticsPage.tsx`：改真实数据聚合，无数据源指标明确标注【演示】

---

## 2026-08-01

### 第一期：后端地基 + 认证 + 任务/日程核心闭环

**后端（从零搭建）**
- Node.js + Express + TypeScript + Prisma + PostgreSQL 16
- 数据模型：User / UserSettings / Task / ScheduleEvent
- 认证：邮箱密码 + bcrypt + JWT（register / login / me）
- 任务 CRUD：GET 列表（status/phase/assignedToMe 过滤）/ POST 新建 / PATCH 编辑 / PATCH complete / DELETE
- 日程 CRUD：GET 按月列表（修复原 demo "只能 5 月"问题）/ POST / PUT / DELETE
- 中间件：requireAuth（JWT Bearer）、asyncHandler、ApiError、errorHandler（Prisma P2025→404 / P2002→409）

**前端（从纯前端原型改造为全栈）**
- 新建 `lib/api.ts`：axios 实例 + 请求拦截器（Bearer token）+ 响应拦截器（401 跳登录）
- 新建 `context/AuthContext.tsx`：user / login / register / logout，token 存 localStorage，启动调 /auth/me 恢复会话
- 新建 `context/QueryProvider.tsx`：TanStack Query Provider
- 新建 `lib/queries.ts`：useTasks / useCreateTask / useUpdateTask / useCompleteTask / useDeleteTask + 日程 hooks
- 新建 `components/RequireAuth.tsx`：路由守卫（未登录跳 /login）
- `App.tsx`：useState<NavTab> → BrowserRouter + 8 个 Route
- `vite.config.ts`：加 /api proxy → 后端 8080
- 清理约 18 处硬编码 Brandon → currentUser
- 新建 `pages/LoginPage.tsx`：Liquid Glass 风格登录/注册页

---

## 2026-07-31

### 项目初始化

- 基于两个开源项目搭建：
  - [cuberfry68-coder/wenxibuddy](https://github.com/cuberfry68-coder/wenxibuddy)
  - [lllll081926i/wxbuddy](https://github.com/lllll081926i/wxbuddy)
- 保留原前端 Liquid Glass 设计系统（index.css + motion.ts + 组件库）
- 项目现状评估：8 页 UI 全部填满，但纯前端、零持久化、无后端、无用户系统
- 制定全栈改造计划：第一期地基 + 任务/日程闭环，后续迭代协作/工作区/AI/文件/通知
- `init` 迁移：User / UserSettings / Task / ScheduleEvent 四表

---

> 本 CHANGELOG 由各期开发过程实时记录，对应 `wenxibuddy-server/prisma/migrations/` 的 11 个迁移历史。
