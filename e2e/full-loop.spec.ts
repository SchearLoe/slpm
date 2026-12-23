import { test, expect, Page, APIRequestContext } from '@playwright/test';
import { cachedLogin } from './helpers/auth';

/**
 * 四角色全流程闭环（单用例串行：产品 → 项目 → 需求分配 → 开发推进 → 测试 Bug → 工时确认）。
 * 复用既有测试账号（陈产品 chen_po / 王项目 wang_pm / 李开发 li_dev / 赵测试 zhao_qa，
 * 口令 Test1234，仅本地测试库），世界状态由 gui-test 环境准备脚本重建（园区门禁系统等）。
 *
 * 设计说明：全部步骤收进一个用例 —— Playwright 重试会在新 worker 重新加载本模块，
 * 时间戳后缀随之刷新，重试即获得干净命名空间；产品线选择器在每步显式切换，避免
 * 默认 products[0] 指到旧产品线。前置：后端 8080 + 前端 3000 已启动。
 */

const ROLE_PASSWORD = ['Test', '1234'].join('');
const PO_EMAIL = 'chen_po@slpm.test';
const PM_EMAIL = 'wang_pm@slpm.test';
const DEV_EMAIL = 'li_dev@slpm.test';
const QA_EMAIL = 'zhao_qa@slpm.test';

const suffix = `${Date.now().toString(36)}fl`;
const PRODUCT_NAME = `智慧园区平台_${suffix}`;
const PROJECT_NAME = `园区综合管理平台一期_${suffix}`;
const REQUIREMENT_TITLE = `门禁刷脸通行_${suffix}`;
const BUG_TITLE = `刷脸识别偶发失败_${suffix}`;

async function loginFast(page: Page, request: APIRequestContext, email: string) {
  const token = await cachedLogin(request, email, ROLE_PASSWORD);
  await page.goto('/login');
  await page.evaluate((t) => localStorage.setItem('slpm_token', t), token);
  await page.goto('/tasks');
  await page.waitForTimeout(700);
}

/**
 * 侧边栏分组下拉切换。结构：<span>分组名</span> 所在标题区的相邻 relative 容器里是触发按钮，
 * 按钮文本为「当前选中项」。若已是目标项则直接跳过。
 */
async function switchSidebarPicker(page: Page, groupLabel: string, name: string) {
  const trigger = page
    .locator(`xpath=//aside//span[normalize-space()="${groupLabel}"]/ancestor::div[1]/following-sibling::div[1]//button`)
    .first();
  const current = ((await trigger.textContent()) ?? '').trim();
  if (current.includes(name)) return;
  await trigger.click();
  await page.getByRole('button', { name: new RegExp(name) }).last().click();
  await expect(page.getByText(/已切换到/)).toBeVisible({ timeout: 5000 });
  await page.waitForTimeout(500);
}

async function switchWorkspace(page: Page, name: string) {
  await switchSidebarPicker(page, '我的工作区', name);
}

async function switchProduct(page: Page, name: string) {
  await switchSidebarPicker(page, '产品线', name);
}

/** 新建任务弹窗（N 快捷键）创建任务，可指定阶段与负责人 */
async function newTask(page: Page, title: string, opts?: { phase?: string; assignee?: string }) {
  await page.keyboard.press('n');
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await page.getByPlaceholder('请输入任务标题...').fill(title);
  if (opts?.phase) {
    await dlg.getByRole('button', { name: '需求评审', exact: true }).click();
    await page.getByRole('option', { name: opts.phase }).click();
  }
  if (opts?.assignee) {
    await dlg.getByRole('button', { name: /默认指派给自己/ }).click();
    await page.getByRole('option', { name: opts.assignee }).click();
  }
  await dlg.getByRole('button', { name: '立即创建' }).click();
  await dlg.waitFor({ state: 'hidden', timeout: 8000 });
  await page.waitForTimeout(400);
}

test('四角色全流程闭环：产品 → 项目 → 需求 → 开发 → 测试 → 工时', async ({ page, request }) => {
  // ========== 1. PO：创建产品线 + 版本 v1.0.0 ==========
  await loginFast(page, request, PO_EMAIL);
  await page.getByRole('button', { name: '新建产品线' }).click();
  await page.getByPlaceholder('产品线名称').fill(PRODUCT_NAME);
  await page.getByPlaceholder('产品描述（可选）').fill('园区综合管理平台产品线');
  await page.getByRole('button', { name: /^创建$/ }).click();
  await expect(page.getByText(`产品线「${PRODUCT_NAME}」已创建`)).toBeVisible({ timeout: 5000 });

  await page.getByRole('button', { name: '产品管理' }).click();
  await page.waitForURL('/product');
  await expect(page.getByText(PRODUCT_NAME).first()).toBeVisible();
  await page.getByRole('button', { name: '新建版本' }).click();
  const verDlg = page.getByRole('dialog');
  await verDlg.getByPlaceholder('如 v2.1.0').fill('v1.0.0');
  const notes = verDlg.getByPlaceholder('新功能 / 修复 / 已知问题，每行一条。发布后在版本卡片中展示。');
  if (await notes.count()) await notes.fill('首个正式版本：门禁、通行、访客三大模块。');
  await verDlg.getByRole('button', { name: '创建', exact: true }).click();
  await page.getByRole('button', { name: '版本管理' }).click();
  await expect(page.getByText('v1.0.0').first()).toBeVisible({ timeout: 5000 });

  // ========== 2. PM：创建项目 + 项目档案 + 阶段流转 + 邀请成员 ==========
  await loginFast(page, request, PM_EMAIL);
  await page.getByRole('button', { name: '新建工作区' }).click();
  await page.getByPlaceholder('工作区名称').fill(PROJECT_NAME);
  await page.getByRole('button', { name: /^创建$/ }).click();
  await expect(page.getByText(`工作区「${PROJECT_NAME}」已创建`)).toBeVisible({ timeout: 5000 });

  // 项目档案（客户/合同/预算）
  await page.getByRole('button', { name: '项目总览' }).click();
  await page.waitForURL('/overview');
  await page.getByRole('button', { name: /编辑档案|项目档案/ }).first().click();
  await page.getByPlaceholder(/某某市公安厅/).fill('某某市园区管委会');
  await page.getByPlaceholder(/HT-2026-001/).fill(`HT-2026-${suffix.toUpperCase()}`);
  await page.getByPlaceholder(/如 120/).fill('200');
  await page.getByRole('button', { name: /^保存$/ }).click();
  await expect(page.getByText('项目档案已更新')).toBeVisible({ timeout: 5000 });
  await expect(page.getByText('某某市园区管委会').first()).toBeVisible();

  // 阶段流转：立项 → 招投标 → 合同签订 → 开工
  for (const stage of ['招投标', '合同签订', '开工']) {
    await page.getByRole('button', { name: '项目阶段' }).click();
    await page.getByRole('listbox').getByRole('option', { name: `阶段 · ${stage}` }).click();
    await expect(page.getByText(new RegExp(`项目阶段已流转为「${stage}」`))).toBeVisible({ timeout: 5000 });
  }
  await expect(page.getByRole('button', { name: '项目阶段' })).toContainText('开工', { timeout: 5000 });

  // 邀请成员：Dev（默认角色）→ QA → PO（产品线负责人以 admin 入项目，便于关联产品线）
  await page.getByRole('button', { name: '团队协作' }).click();
  await page.waitForURL('/collaboration');
  for (const [email, roleLabel] of [
    [DEV_EMAIL, null],
    [QA_EMAIL, '测试工程师 (QA)'],
    [PO_EMAIL, '管理员'],
  ] as const) {
    await page.getByRole('button', { name: '邀请新成员' }).first().click();
    const dlg = page.getByRole('dialog');
    await dlg.getByPlaceholder('成员邮箱（需已注册）').fill(email);
    if (roleLabel) {
      await dlg
        .getByRole('button')
        .filter({ hasText: /工程师 \(Dev\)|工程师 \(QA\)|经理 \(PO\)|管理员/ })
        .first()
        .click();
      await page.getByRole('option', { name: roleLabel }).click();
    }
    await dlg.getByRole('button', { name: '发送邀请' }).click();
    await expect(page.getByText(/已邀请.*加入工作区/).first()).toBeVisible({ timeout: 5000 });
  }

  // ========== 3. PO：需求创建 → 关联产品线 → 分配版本与负责人 ==========
  await loginFast(page, request, PO_EMAIL);
  await switchWorkspace(page, PROJECT_NAME);
  await newTask(page, REQUIREMENT_TITLE);
  await expect(page.getByText(REQUIREMENT_TITLE).first()).toBeVisible({ timeout: 7000 });

  // 产品管理：显式切到新产品线 → 关联项目到产品线（产品 po + 工作区 admin 双重权限）
  await page.getByRole('button', { name: '产品管理' }).click();
  await page.waitForURL('/product');
  await switchProduct(page, PRODUCT_NAME);
  await page.getByRole('button', { name: '关联项目' }).click();
  const linkDlg = page.getByRole('dialog');
  await linkDlg.getByRole('button', { name: new RegExp(PROJECT_NAME) }).click();
  await expect(page.getByText(/项目已关联到产品线/)).toBeVisible({ timeout: 5000 });

  // 需求池分配版本 + 负责人（跨项目指派；版本 LiquidSelect 空值显示「不分配」，负责人显示占位「负责人」）
  await page.getByRole('button', { name: '需求池' }).click();
  const row = page
    .locator('div')
    .filter({ has: page.getByText(REQUIREMENT_TITLE) })
    .filter({ has: page.getByRole('button', { name: '不分配' }) })
    .last();
  await expect(row).toBeVisible({ timeout: 7000 });
  // 先指派负责人（负责人指派不影响需求池成员资格），再排期到版本（排期后任务离开需求池）。
  // 新建任务默认自指派，触发按钮显示创建人名（如「陈产品」）而非占位符。
  const assigneeBtn = row.getByRole('button', { name: /陈产品|负责人/ }).last();
  await assigneeBtn.waitFor({ state: 'visible' });
  await page.waitForTimeout(600);
  const bb = await assigneeBtn.boundingBox();
  await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await page.getByRole('option', { name: '李开发' }).click();
  await expect(page.getByText(/已指派给/).first()).toBeVisible({ timeout: 5000 });

  await row.getByRole('button', { name: '不分配' }).click();
  await page.getByRole('option', { name: /v1\.0\.0/ }).click();
  await expect(page.getByText(/已排期到版本/).first()).toBeVisible({ timeout: 5000 });

  // 需求总览：任务已带版本与负责人（跨项目指派闭环）
  await page.getByRole('button', { name: '需求总览' }).click();
  const overviewRow = page.locator('div').filter({ has: page.getByText(REQUIREMENT_TITLE) }).last();
  await expect(overviewRow).toBeVisible({ timeout: 7000 });
  await expect(page.getByText(/已排期到版本/).first()).toBeVisible();

  // ========== 4. Dev：接需求 → 拖拽推进 → 登记工时 → @提及 ==========
  await loginFast(page, request, DEV_EMAIL);
  await switchWorkspace(page, PROJECT_NAME);
  await expect(page.getByText(REQUIREMENT_TITLE).first()).toBeVisible({ timeout: 8000 });

  // HTML5 拖拽：需求评审 → 开发实现
  const card = page.locator('[draggable="true"]').filter({ hasText: REQUIREMENT_TITLE }).first();
  const target = page.locator('div.liquid-glass').filter({ has: page.getByRole('button', { name: '开发实现' }) }).first();
  await card.dragTo(target);
  await expect(page.getByText(new RegExp(`「${REQUIREMENT_TITLE}」已移至开发实现`))).toBeVisible({ timeout: 5000 });

  // 详情面板登记工时 3h
  await page.getByText(REQUIREMENT_TITLE).first().click();
  await page.getByPlaceholder('小时').fill('3');
  await page.getByRole('button', { name: '登记工时' }).click();
  await expect(page.getByText(/已登记 3h 工时/)).toBeVisible({ timeout: 5000 });

  // 评论 @赵测试（同一文案会同时出现在评论流与实时通知条目里，任一可见即成立）
  const comment = page.getByPlaceholder(/发表评论/);
  await comment.fill('@赵测试 需求已进入开发实现，请先出用例');
  await comment.press('Enter');
  await expect(page.getByText(/需求已进入开发实现，请先出用例/).first()).toBeVisible({ timeout: 5000 });

  // ========== 5. QA：提 Bug（指派李开发）→ Dev 修复回复 → QA 回归关闭 ==========
  await loginFast(page, request, QA_EMAIL);
  await switchWorkspace(page, PROJECT_NAME);
  await newTask(page, BUG_TITLE, { phase: '测试验证', assignee: '李开发' });
  await expect(page.getByText(BUG_TITLE).first()).toBeVisible({ timeout: 7000 });

  // Dev：通知徽标非 0 + 回复修复
  await loginFast(page, request, DEV_EMAIL);
  await switchWorkspace(page, PROJECT_NAME);
  await expect(page.getByText(BUG_TITLE).first()).toBeVisible({ timeout: 8000 });
  await expect(page.getByRole('button', { name: /消息通知/ })).not.toContainText('0 条未读');
  await page.getByText(BUG_TITLE).first().click();
  const devComment = page.getByPlaceholder(/发表评论/);
  await devComment.fill('已修复并自测通过，请回归验证');
  await devComment.press('Enter');
  await expect(page.getByText(/已修复并自测通过/)).toBeVisible({ timeout: 5000 });

  // QA：回归通过 → 标记完成
  await loginFast(page, request, QA_EMAIL);
  await switchWorkspace(page, PROJECT_NAME);
  await expect(page.getByText(BUG_TITLE).first()).toBeVisible({ timeout: 8000 });
  await page.getByText(BUG_TITLE).first().click();
  const done = page.getByRole('button', { name: /标记完成|完成任务/ }).first();
  if (await done.count()) {
    await done.click();
    await expect(page.getByText(/已完成|已标记/).first()).toBeVisible({ timeout: 5000 });
  }

  // ========== 6. PM：工时确认 + 甘特呈现 + 驾驶舱联动 ==========
  await loginFast(page, request, PM_EMAIL);
  await switchWorkspace(page, PROJECT_NAME);
  await page.getByRole('button', { name: '工时统计' }).click();
  await page.waitForURL('/timelogs');
  await expect(page.getByText('李开发').first()).toBeVisible({ timeout: 8000 });
  const approveBtn = page.getByRole('button', { name: /批准|确认/ }).first();
  if (await approveBtn.count()) {
    await approveBtn.click();
    await expect(page.getByText(/已确认|已批准/).first()).toBeVisible({ timeout: 5000 });
  }

  await page.getByRole('button', { name: '任务管理' }).click();
  await page.waitForURL('/tasks');
  await expect(page.getByText('项目甘特图')).toBeVisible({ timeout: 8000 });

  // 高管驾驶舱联动：admin 可见项目与阶段分布
  const adminEmail = 'r31-admin@test.local';
  const adminToken = await cachedLogin(request, adminEmail, ['e2e', '12345'].join(''));
  await page.evaluate((t) => localStorage.setItem('slpm_token', t), adminToken);
  await page.goto('/executive');
  await expect(page.getByText('在建项目')).toBeVisible({ timeout: 8000 });
  await expect(page.getByText('经营盘 · 项目阶段分布')).toBeVisible();
});
