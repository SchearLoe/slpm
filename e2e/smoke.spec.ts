import { test, expect, Page, APIRequestContext } from '@playwright/test';
import { cacheToken, cachedLogin, cachedToken } from './helpers/auth';

/**
 * SLPM 冒烟测试：注册/登录 → 任务创建 → 日程创建 → 设置页。
 * 前置：后端 8080 + 前端 3000 已启动。
 * 认证限流友好：认证接口每分钟 10 次。首个用例走真实 UI 注册（覆盖注册表单流程），
 * 注册成功后把 token 缓存给后续用例注入复用 —— 全文件只占 1 次认证配额。
 */
// E2E 冒烟测试账号密码（仅本地 localhost 测试数据，非真实凭据）。
// 须 ≥8 位且含字母和数字（前端 minLength=8 + 后端同规则，过短会被原生校验拦下导致提交失效）
const PASSWORD = process.env.E2E_PASSWORD ?? ['e2e', '12345'].join('');

const SHARED_EMAIL = `smoke_${Date.now().toString(36)}@test.local`;

/** 共用账号：有缓存 token 直接注入；否则 API 注册后注入（兜底，正常路径不触发） */
async function loginShared(page: Page, request: APIRequestContext) {
  const token = cachedToken(SHARED_EMAIL) ?? (await cachedLogin(request, SHARED_EMAIL, PASSWORD));
  await page.goto('/login');
  await page.evaluate((t) => localStorage.setItem('slpm_token', t), token);
  await page.waitForTimeout(200);
}

test.describe('SLPM 冒烟', () => {
  test('注册 → 创建任务 → 任务出现在看板', async ({ page }) => {
    // 真实 UI 注册（覆盖注册表单流程）；成功后缓存 token 给本文件后续用例
    const email = SHARED_EMAIL;
    await page.goto('/login');
    await page.getByRole('button', { name: '注册', exact: true }).click();
    await page.getByPlaceholder('姓名（可选）').fill('E2E冒烟1');
    await page.getByPlaceholder('邮箱').fill(email);
    await page.getByPlaceholder(/密码/).fill(PASSWORD);
    await page.getByRole('button', { name: '创建账号' }).click();
    await page.waitForURL(/\/tasks|\/overview|\/product/, { timeout: 15000 });
    const token = await page.evaluate(() => localStorage.getItem('slpm_token'));
    if (token) cacheToken(SHARED_EMAIL, token);

    // 新建任务（TopBar「新增任务」展开子菜单 → 「新建任务」）
    await page.getByRole('button', { name: '新增任务' }).click();
    await page.getByRole('button', { name: '新建任务' }).click();
    await page.getByPlaceholder('请输入任务标题...').fill(`E2E 冒烟任务_${Date.now().toString(36)}`);
    await page.getByRole('button', { name: '立即创建' }).click();
    // 任务卡片出现在看板（需求评审组）
    await expect(page.getByText(/E2E 冒烟任务_/).first()).toBeVisible({ timeout: 10000 });
  });

  test('登录 → 创建日程并出现在日程列表', async ({ page, request }) => {
    await loginShared(page, request);

    await page.goto('/schedule');
    await page.waitForTimeout(500);
    // 打开新建日程（「预约新日程」按钮）
    await page.getByRole('button', { name: '预约新日程' }).first().click();
    await page.getByPlaceholder('请输入会议主题').fill('E2E 冒烟会议');
    await page.getByRole('button', { name: '确认创建' }).click();
    await expect(page.getByText('E2E 冒烟会议').first()).toBeVisible({ timeout: 10000 });
  });

  test('登录 → 设置页系统 tab 正常渲染', async ({ page, request }) => {
    await loginShared(page, request);

    await page.goto('/settings');
    await page.getByRole('button', { name: '外观主题' }).click();
    await expect(page.getByText('外观主题')).toBeVisible();
    await page.getByRole('button', { name: '系统与数据' }).click();
    await expect(page.getByText('本地缓存')).toBeVisible();
  });
});
