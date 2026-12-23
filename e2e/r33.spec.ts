import { test, expect, Page, APIRequestContext } from '@playwright/test';
import { cachedLogin } from './helpers/auth';

/**
 * R3.3 专属回归：报表中心（周报/月报/三维工时透视 + xlsx·pdf 导出）。
 * 覆盖：executive 全局三视图渲染与双格式导出、system_admin ⌘K 入口、
 * PM 项目范围选择与导出、Dev（在项目工作区）入口隐藏与个人工作区兜底。
 * 前置：后端 8080 + 前端 3000 已启动；测试世界含园区门禁系统（wang_pm=admin），
 * r31.spec 已注册 r31-admin@test.local（system_admin）。
 */

const PASSWORD = ['Test', '1234'].join('');
const ADMIN_PASSWORD = process.env.E2E_PASSWORD ?? ['e2e', '12345'].join('');
const ADMIN_EMAIL = 'r31-admin@test.local'; // r31.spec 已注册并提权 system_admin
const BOSS_EMAIL = 'liu_boss@slpm.test'; // R3.1 轮已授予 executive
const PM_EMAIL = 'wang_pm@slpm.test';
const DEV_EMAIL = 'li_dev@slpm.test';

async function loginFast(page: Page, request: APIRequestContext, email: string, password: string) {
  const token = await cachedLogin(request, email, password);
  await page.goto('/login');
  await page.evaluate((t) => localStorage.setItem('slpm_token', t), token);
  await page.goto('/tasks');
  await page.waitForTimeout(700);
}

/** 切换工作区（侧栏分组下拉；r32 同款交互） */
async function switchWorkspace(page: Page, wsName: string) {
  const trigger = page
    .locator('xpath=//aside//span[normalize-space()="我的工作区"]/ancestor::div[1]/following-sibling::div[1]//button')
    .first();
  if (((await trigger.textContent()) ?? '').includes(wsName)) return;
  await trigger.click();
  await page.getByRole('button', { name: new RegExp(wsName) }).last().click();
  await expect(page.getByText(/已切换到/)).toBeVisible({ timeout: 5000 });
  await page.waitForTimeout(500);
}

test.describe('R3.3 报表中心', () => {
  test('executive：全局周报 → 月报 → 工时透视 → xlsx/pdf 导出', async ({ page, request }) => {
    await loginFast(page, request, BOSS_EMAIL, PASSWORD);

    // 侧栏入口可见
    await expect(page.locator('aside').getByText('报表中心', { exact: true })).toBeVisible({ timeout: 5000 });

    await page.goto('/reports');
    await expect(page.getByRole('heading', { name: '报表中心' })).toBeVisible({ timeout: 8000 });

    // 周报：KPI 四卡 + 项目卡 + 口径说明
    await expect(page.getByText('新增任务').first()).toBeVisible({ timeout: 8000 });
    await expect(page.getByText('完成任务').first()).toBeVisible();
    await expect(page.getByText('周期工时').first()).toBeVisible();
    await expect(page.getByText('统计周期', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('成员工时 Top 10')).toBeVisible();

    // 导出 xlsx / pdf（blob 下载）
    const xlsxPromise = page.waitForEvent('download', { timeout: 30000 });
    await page.getByTestId('export-xlsx').click();
    const xlsx = await xlsxPromise;
    expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);
    await expect(page.getByText('报表已导出')).toBeVisible({ timeout: 5000 });

    const pdfPromise = page.waitForEvent('download', { timeout: 30000 });
    await page.getByTestId('export-pdf').click();
    const pdf = await pdfPromise;
    expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);

    // 月报：经营条（人力成本 / 回款）
    await page.getByRole('button', { name: '月报', exact: true }).click();
    await expect(page.getByText('人力成本', { exact: false }).first()).toBeVisible({ timeout: 8000 });
    await expect(page.getByText('本期回款到账', { exact: false }).first()).toBeVisible();

    // 工时透视：表头 + 合计结构
    await page.getByRole('button', { name: '工时透视' }).click();
    await expect(page.getByTestId('hours-matrix-table')).toBeVisible({ timeout: 8000 });
    await expect(page.getByTestId('hours-matrix-table').getByText('成员').first()).toBeVisible();
    await expect(page.getByTestId('hours-matrix-table').getByText('合计', { exact: true }).first()).toBeVisible();
  });

  test('system_admin：⌘K 命令面板跳转报表中心（全局范围）', async ({ page, request }) => {
    await loginFast(page, request, ADMIN_EMAIL, ADMIN_PASSWORD);

    // Ctrl+K → 输入「报表」→ Enter 执行首条命中命令
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder('搜索页面、操作、快捷键…').fill('报表', { timeout: 5000 });
    await page.keyboard.press('Enter');
    await page.waitForURL('**/reports', { timeout: 5000 });
    await expect(page.getByRole('heading', { name: '报表中心' })).toBeVisible({ timeout: 8000 });
    await expect(page.getByText('全部项目').first()).toBeVisible({ timeout: 5000 });
  });

  test('PM：范围选择器定位到园区门禁系统 + 项目周报导出', async ({ page, request }) => {
    await loginFast(page, request, PM_EMAIL, PASSWORD);
    await page.goto('/reports');

    await expect(page.getByRole('heading', { name: '报表中心' })).toBeVisible({ timeout: 8000 });

    // 非高管无「全部项目」：打开范围选择器，显式选择自己管理的园区门禁系统
    await page.getByRole('button', { name: '报表统计范围' }).click();
    await page.getByRole('option', { name: '园区门禁系统' }).click({ timeout: 5000 });

    // 口径条显示项目 scope + 项目卡出现
    await expect(page.getByText(/项目「园区门禁系统」/).first()).toBeVisible({ timeout: 8000 });
    await expect(page.getByText('园区门禁系统').first()).toBeVisible();

    const xlsxPromise = page.waitForEvent('download', { timeout: 30000 });
    await page.getByTestId('export-xlsx').click();
    const xlsx = await xlsxPromise;
    expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);
  });

  test('Dev：项目工作区无入口 + 直达 /reports 落到个人工作区报表', async ({ page, request }) => {
    await loginFast(page, request, DEV_EMAIL, PASSWORD);

    // 切到园区门禁系统（li_dev 在此是 dev 角色）→ 侧栏与 ⌘K 均无报表中心
    await switchWorkspace(page, '园区门禁系统');
    await expect(page.locator('aside').getByText('报表中心', { exact: true })).toHaveCount(0);

    await page.keyboard.press('Control+k');
    await page.getByPlaceholder('搜索页面、操作、快捷键…').fill('报表', { timeout: 5000 });
    await expect(page.getByText('无匹配命令')).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('Escape');

    // 直达 /reports：非当前项目 PM → 自动兜底到其个人工作区（唯一 admin 项目）的报表
    await page.goto('/reports');
    await expect(page.getByRole('heading', { name: '报表中心' })).toBeVisible({ timeout: 8000 });
    await expect(page.getByText(/项目「我的工作区」/).first()).toBeVisible({ timeout: 8000 });
  });
});
