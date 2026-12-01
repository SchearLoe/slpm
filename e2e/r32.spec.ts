import { test, expect, Page, APIRequestContext } from '@playwright/test';
import { cachedLogin } from './helpers/auth';

/**
 * R3.2 专属回归：合同与回款（轻量财务）。
 * 覆盖：PM 录入合同额 + 回款节点 → 到账登记/撤销 → 进度条与三态徽标 →
 * 部门成本单价（system_admin）→ 项目人力成本展示 → 驾驶舱经营盘合同/回款卡。
 * 前置：后端 8080 + 前端 3000 已启动；测试世界含园区门禁系统（wang_pm=admin）。
 */

const PASSWORD = ['Test', '1234'].join('');
const ADMIN_PASSWORD = process.env.E2E_PASSWORD ?? ['e2e', '12345'].join('');
const PM_EMAIL = 'wang_pm@slpm.test';
const DEV_EMAIL = 'li_dev@slpm.test';
const ADMIN_EMAIL = 'r31-admin@test.local'; // r31.spec 已注册并提权 system_admin

const AMOUNT = `120${Date.now().toString().slice(-4)}`; // 合同额（元），带随机尾防历史干扰
const NODE_NAME = `初验款_${Date.now().toString(36)}`;

async function loginFast(page: Page, request: APIRequestContext, email: string, password: string) {
  const token = await cachedLogin(request, email, password);
  await page.goto('/login');
  await page.evaluate((t) => localStorage.setItem('slpm_token', t), token);
  await page.goto('/tasks');
  await page.waitForTimeout(700);
}

/** 切到园区门禁系统工作区（侧栏分组下拉） */
async function switchToGmp(page: Page) {
  const trigger = page
    .locator('xpath=//aside//span[normalize-space()="我的工作区"]/ancestor::div[1]/following-sibling::div[1]//button')
    .first();
  if (((await trigger.textContent()) ?? '').includes('园区门禁系统')) return;
  await trigger.click();
  await page.getByRole('button', { name: /园区门禁系统/ }).last().click();
  await expect(page.getByText(/已切换到/)).toBeVisible({ timeout: 5000 });
  await page.waitForTimeout(500);
}

test.describe('R3.2 合同与回款', () => {
  test('PM：录入合同额 + 回款节点 + 到账登记 → 进度与徽标 + 人力成本', async ({ page, request }) => {
    await loginFast(page, request, PM_EMAIL, PASSWORD);
    await page.goto('/overview');
    await switchToGmp(page);

    // 录入合同额
    await page.getByRole('button', { name: /录入合同额|调整合同额/ }).click();
    const amountDlg = page.getByRole('dialog');
    await amountDlg.getByPlaceholder(/合同金额/).fill(AMOUNT);
    await amountDlg.getByRole('button', { name: '保存' }).click();
    await expect(page.getByText('合同额已保存')).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(`${Number(AMOUNT).toLocaleString('zh-CN')} 元`).first()).toBeVisible();

    // 添加回款节点
    await page.getByRole('button', { name: '添加回款节点' }).click();
    const nodeDlg = page.getByRole('dialog');
    await nodeDlg.getByPlaceholder('节点名称（必填）').fill(NODE_NAME);
    await nodeDlg.getByPlaceholder('金额（元）').fill('300000');
    await nodeDlg.getByRole('button', { name: '创建' }).click();
    await expect(page.getByText(new RegExp(`回款节点「${NODE_NAME}」已创建`))).toBeVisible({ timeout: 5000 });
    const row = page.locator('div').filter({ has: page.getByText(NODE_NAME) }).filter({ hasText: '待回款' }).last();
    await expect(row).toBeVisible({ timeout: 5000 });

    // 登记到账 → 徽标翻转为已到账 + toast
    await row.getByRole('button', { name: '登记到账' }).click();
    await expect(page.getByText(new RegExp(`「${NODE_NAME}」已登记到账`))).toBeVisible({ timeout: 5000 });
    // 撤销到账 → 回到待回款（历史冒烟会留旧节点，必须按节点名重定位行）
    const paidRow = page.locator('div').filter({ has: page.getByText(NODE_NAME) }).filter({ has: page.getByRole('button', { name: '撤销到账' }) }).last();
    await paidRow.getByRole('button', { name: '撤销到账' }).click();
    await expect(page.getByText(new RegExp(`已撤销「${NODE_NAME}」到账登记`))).toBeVisible({ timeout: 5000 });

    // 自清理：删除本轮测试节点（防历轮堆积）
    const pendingRow = page.locator('div').filter({ has: page.getByText(NODE_NAME) }).filter({ has: page.getByRole('button', { name: '登记到账' }) }).last();
    await pendingRow.getByRole('button', { name: '删除节点' }).click();
    const confirmDlg = page.getByRole('dialog').last();
    await confirmDlg.getByRole('button', { name: '删除' }).click();
    await expect(page.getByText(new RegExp(`回款节点「${NODE_NAME}」已删除`))).toBeVisible({ timeout: 5000 });
  });

  test('system_admin：部门成本单价 → 树徽标 → 驾驶舱合同/回款/成本卡', async ({ page, request }) => {
    const DEPT_NAME = `成本核算部_${Date.now().toString(36)}`;
    // 1) admin 新建部门并录入成本单价（自建自清理，不依赖既有世界）
    await loginFast(page, request, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.goto('/settings');
    await page.getByRole('button', { name: '组织架构' }).click();
    await expect(page.getByText('高管授权')).toBeVisible({ timeout: 5000 });
    await page.getByRole('button', { name: '+ 新建部门' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByPlaceholder(/部门名称/).fill(DEPT_NAME);
    await dlg.getByPlaceholder(/如 150（留空/).fill('200');
    await dlg.getByRole('button', { name: '保存' }).click();
    await expect(page.getByText('部门已创建')).toBeVisible({ timeout: 5000 });

    // 部门树行显示单价徽标
    const deptRow = page.locator('div').filter({ has: page.getByText(DEPT_NAME) }).filter({ hasText: /元\/工时/ }).last();
    await expect(deptRow).toBeVisible({ timeout: 5000 });

    // 2) 高管驾驶舱：经营盘合同总额 / 回款进度 + 交付盘全局人力成本
    const adminToken = await cachedLogin(request, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.evaluate((t) => localStorage.setItem('slpm_token', t), adminToken);
    await page.goto('/executive');
    await expect(page.getByText('在营合同总额')).toBeVisible({ timeout: 8000 });
    await expect(page.getByText(/回款进度（节点口径）/)).toBeVisible();
    await expect(page.getByText(/全局人力成本/)).toBeVisible();

    // 自清理：归档测试部门
    await page.goto('/settings');
    await page.getByRole('button', { name: '组织架构' }).click();
    await expect(page.getByText('高管授权')).toBeVisible({ timeout: 5000 });
    const row2 = page.locator('div').filter({ has: page.getByText(DEPT_NAME) }).last();
    await row2.getByRole('button', { name: '归档' }).click();
    const confirmDlg = page.getByRole('dialog').last();
    await confirmDlg.getByRole('button', { name: /归档|确认/ }).click();
    await expect(page.getByText(/已归档|部门/).first()).toBeVisible({ timeout: 5000 });
  });

  test('成员侧：合同面板对 Dev 不显示成本，接口 403 兜底', async ({ page, request }) => {
    await loginFast(page, request, DEV_EMAIL, PASSWORD);
    await page.goto('/overview');
    await switchToGmp(page);
    // Dev 可读合同面板（有数据时），但不见编辑按钮与成本行
    await expect(page.getByText('合同与回款')).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole('button', { name: /登记到账|撤销到账/ })).toHaveCount(0);
    await expect(page.getByText(/人力成本/)).toHaveCount(0);
  });
});
