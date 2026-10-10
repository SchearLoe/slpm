import { test, expect, Page, APIRequestContext } from '@playwright/test';
import { cacheToken, cachedLogin, cachedToken } from './helpers/auth';

/**
 * R1 专属回归：任务编号 T-x、工时登记闭环、工时统计页、负责人选择/改派、
 * 批量「回收站」、协作页自发消息禁用、燃尽图按工时口径。
 * 前置：后端 8080 + 前端 3000 已启动。
 */

const PASSWORD = process.env.E2E_PASSWORD ?? ['e2e', '12345'].join('');
const ROLE_PASSWORD = ['Test', '1234'].join('');

let seq = 0;
const unique = (p: string) => `${p}_r1_${Date.now().toString(36)}_${++seq}@test.local`;

async function register(page: Page, email: string, name: string) {
  await page.goto('/login');
  await page.getByRole('button', { name: '注册', exact: true }).click();
  await page.getByPlaceholder('姓名（可选）').fill(name);
  await page.getByPlaceholder('邮箱').fill(email);
  await page.getByPlaceholder(/密码/).fill(PASSWORD);
  await page.getByRole('button', { name: '创建账号' }).click();
  await page.waitForURL(/\/tasks|\/overview|\/product/, { timeout: 15000 });
}

async function loginFast(page: Page, request: APIRequestContext, email: string, password = ROLE_PASSWORD) {
  const token = await cachedLogin(request, email, password);
  await page.goto('/login');
  await page.evaluate((t) => localStorage.setItem('slpm_token', t), token);
  await page.goto('/tasks');
  await page.waitForTimeout(600);
}

// R2.1 限流优化：认证接口每分钟 10 次。本文件的 UI 注册用例共用一个账号 ——
// 首个用例走真实 UI 注册（覆盖注册表单流程）并缓存 token，后续用例注入复用。
const SHARED_EMAIL = `r1shared_${Date.now().toString(36)}@test.local`;
async function loginShared(page: Page, request: APIRequestContext) {
  if (!cachedToken(SHARED_EMAIL)) {
    await register(page, SHARED_EMAIL, 'R1共用用户');
    const token = await page.evaluate(() => localStorage.getItem('slpm_token'));
    if (token) cacheToken(SHARED_EMAIL, token);
    return;
  }
  await loginFast(page, request, SHARED_EMAIL, PASSWORD);
}

async function switchWorkspace(page: Page, name: string) {
  await page.getByRole('button', { name: /我的工作区|园区门禁系统|SLPM 核心研发/ }).first().click();
  await page.getByRole('button', { name: new RegExp(name) }).last().click();
  await page.waitForTimeout(600);
}

/** 打开新建任务弹窗（N 快捷键优先，未生效兜底点顶栏按钮） */
async function openNewTaskModal(page: Page) {
  await page.keyboard.press('n');
  const dlg = page.getByRole('dialog');
  if (!(await dlg.isVisible().catch(() => false))) {
    await page.waitForTimeout(400);
    if (!(await dlg.isVisible().catch(() => false))) {
      await page.getByRole('button', { name: '新增任务' }).click();
    }
  }
  return dlg;
}

async function createTaskViaUI(page: Page, title: string) {
  const dlg = await openNewTaskModal(page);
  await dlg.getByPlaceholder('请输入任务标题...').fill(title);
  await dlg.getByRole('button', { name: '立即创建' }).click();
  await page.waitForTimeout(500);
}

test.describe('R1 任务编号', () => {
  test('任务卡片与详情展示业务编号 T-x', async ({ page, request }) => {
    await loginShared(page, request);
    await createTaskViaUI(page, `编号验证任务_${Date.now().toString(36)}`);
    // 看板卡片展示 T- 数字编号（不再是 cuid）
    await expect(page.locator('body')).toContainText(/T-\d+/);
    // 打开详情面板 → 编号行 + 工时登记区块同时可见
    await page.locator('body').getByText(/编号验证任务_/).first().click();
    await page.waitForTimeout(400);
    await expect(page.getByText('工时登记')).toBeVisible();
    await expect(page.locator('body')).toContainText(/T-\d+/);
  });
});

test.describe('R1 工时闭环', () => {
  test('任务详情登记工时 → 列表出现待确认记录', async ({ page, request }) => {
    await loginShared(page, request);
    await createTaskViaUI(page, `工时登记任务_${Date.now().toString(36)}`);
    await page.locator('body').getByText(/工时登记任务_/).first().click();
    await page.waitForTimeout(400);
    const panel = page.locator('div').filter({ has: page.getByText('工时登记') }).last();
    // 填工时 2.5h（默认今天），备注后 Enter
    await page.getByPlaceholder('小时').fill('2.5');
    await page.getByPlaceholder(/备注/).fill('E2E 自动登记');
    await page.getByPlaceholder(/备注/).press('Enter');
    await expect(page.locator('body')).toContainText(/已登记|待确认/);
    // 工时合计展示 2.5h
    await expect(page.locator('body')).toContainText(/2\.5h/);
  });

  test('工时统计页渲染 + 导出按钮', async ({ page, request }) => {
    await loginFast(page, request, 'wang_pm@slpm.test');
    await switchWorkspace(page, '园区门禁系统');
    await page.goto('/timelogs');
    await expect(page.getByText('本月总工时')).toBeVisible();
    await expect(page.getByText('成员工时排行')).toBeVisible();
    await expect(page.getByText(/实际 vs 预估|任务工时分布/)).toBeVisible();
    await expect(page.getByRole('button', { name: /导出月报/ })).toBeVisible();
  });
});

test.describe('R1 指派体验', () => {
  test('新建任务可选负责人（成员下拉）', async ({ page, request }) => {
    await loginFast(page, request, 'wang_pm@slpm.test');
    await switchWorkspace(page, '园区门禁系统');
    const dlg = await openNewTaskModal(page);
    // 负责人下拉默认为「我自己」，展开后含其他成员
    await page.getByRole('button', { name: /默认指派给自己|我自己/ }).first().click();
    await page.getByRole('option', { name: /李开发|赵测试|王项目/ }).first().click();
    const title = `指派下拉任务_${Date.now().toString(36)}`;
    await dlg.getByPlaceholder('请输入任务标题...').fill(title);
    await dlg.getByRole('button', { name: '立即创建' }).click();
    await page.waitForTimeout(500);
    await expect(page.locator('body')).toContainText(title);
  });

  test('协作页对自己的发消息按钮禁用', async ({ page, request }) => {
    await loginFast(page, request, 'wang_pm@slpm.test');
    await switchWorkspace(page, '园区门禁系统');
    await page.goto('/collaboration');
    await page.waitForTimeout(600);
    const selfBtn = page.getByRole('button', { name: '这是你自己' }).first();
    await expect(selfBtn).toBeDisabled();
  });

  test('批量操作按钮为「回收站」（可恢复）', async ({ page, request }) => {
    await loginShared(page, request);
    await createTaskViaUI(page, `批量归档任务A_${Date.now().toString(36)}`);
    await createTaskViaUI(page, `批量归档任务B_${Date.now().toString(36)}`);
    await page.getByRole('button', { name: '批量', exact: true }).click();
    // 勾选第一个任务（第一个「回收站」是筛选页签，第二个是批量工具条按钮）
    await page.locator('body').getByText(/批量归档任务A_/).first().click();
    const batchBtn = page.getByRole('button', { name: '回收站', exact: true }).nth(1);
    await expect(batchBtn).toBeVisible();
    await batchBtn.click();
    await expect(page.locator('body')).toContainText(/已移入回收站 1 个任务/);
    // 回收站可见并恢复
    await page.getByRole('button', { name: '回收站' }).first().click();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: /恢复/ }).first().click();
    await expect(page.locator('body')).toContainText('任务已恢复');
  });
});

test.describe('R1 燃尽与甘特', () => {
  test('燃尽图支持按工时口径切换', async ({ page, request }) => {
    await loginFast(page, request, 'wang_pm@slpm.test');
    await switchWorkspace(page, '园区门禁系统');
    await page.goto('/overview');
    await page.getByRole('button', { name: '健康度' }).click();
    await page.getByRole('button', { name: '按工时' }).click();
    // 有预估工时则显示曲线（共 Xh），无则显示友好提示
    await expect(page.locator('body')).toContainText(/按预估工时|预估工时|共 \d+/);
    await page.getByRole('button', { name: '按任务数' }).click();
    await expect(page.locator('body')).toContainText(/个有截止日期的任务|无截止日期任务/);
  });
});
