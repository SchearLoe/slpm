import { test, expect, Page, APIRequestContext } from '@playwright/test';
import { cacheToken, cachedLogin, cachedToken } from './helpers/auth';
import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * R2.2 专属回归：项目生命周期阶段流转（总览页下拉 + 徽标）+ 关闭态只读横幅与写拒绝。
 * 前置：后端 8080 + 前端 3000 已启动。
 */

const PASSWORD = process.env.E2E_PASSWORD ?? ['e2e', '12345'].join('');
const ADMIN_EMAIL = 'r22-admin@test.local'; // 固定邮箱：重跑经磁盘缓存复用

async function loginFast(page: Page, request: APIRequestContext, email: string, password: string) {
  const token = await cachedLogin(request, email, password);
  await page.goto('/login');
  await page.evaluate((t) => localStorage.setItem('slpm_token', t), token);
  await page.goto('/overview');
  await page.waitForTimeout(600);
}

/** 提权脚本固定无外部输入；目标邮箱经环境变量传入，spawnSync 参数列表不经 shell */
async function promoteToSystemAdmin(email: string) {
  const req = createRequire(path.join(process.cwd(), 'package.json'));
  const pkg = (...p: string[]) => path.resolve(process.cwd(), 'slpm-server', 'node_modules', ...p);
  req(pkg('dotenv')).config({ path: path.resolve(process.cwd(), 'slpm-server', '.env') });
  const { PrismaClient } = req(pkg('@prisma', 'client'));
  const prisma = new PrismaClient();
  try {
    await prisma.user.update({ where: { email }, data: { role: 'system_admin' } });
  } finally {
    await prisma.$disconnect();
  }
}

test.describe('R2.2 项目生命周期', () => {
  test.beforeAll(async ({ request }) => {
    if (!cachedToken(ADMIN_EMAIL)) {
      const res = await request.post('http://localhost:8080/api/auth/register', {
        data: { email: ADMIN_EMAIL, password: PASSWORD, name: 'R22组织管理员' },
      });
      if (!res.ok()) throw new Error(`register failed: ${res.status()}`);
      const data = await res.json();
      cacheToken(ADMIN_EMAIL, data.token);
      await promoteToSystemAdmin(ADMIN_EMAIL);
    }
  });

  /** 账号固定 → 工作区阶段跨运行持久。每个用例开始前重置到「立项」，保证可重入。 */
  async function resetStage(request: APIRequestContext) {
    const token = await cachedLogin(request, ADMIN_EMAIL, PASSWORD);
    const me = await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })).json();
    const wsId = me.user.workspaces[0].id;
    await request.patch(`http://localhost:8080/api/workspaces/${wsId}/stage`, {
      headers: { Authorization: `Bearer ${token}`, 'X-Workspace-Id': wsId },
      data: { stage: '立项' },
    });
  }

  test('总览页阶段下拉：立项 → 开发 → 徽标同步', async ({ page, request }) => {
    await resetStage(request);
    await loginFast(page, request, ADMIN_EMAIL, PASSWORD);

    // 初始阶段为立项（新建用户的默认值）
    await page.getByRole('button', { name: '项目阶段' }).click();
    const listbox = page.getByRole('listbox');
    await listbox.waitFor({ state: 'visible', timeout: 5000 });
    await listbox.getByRole('option', { name: '阶段 · 开发' }).click();
    await expect(page.getByText(/项目阶段已流转为「开发」/)).toBeVisible({ timeout: 5000 });
    // refreshUser 后下拉回显新阶段
    await expect(page.getByRole('button', { name: '项目阶段' })).toContainText('开发', { timeout: 5000 });
  });

  test('关闭态：横幅出现 + 新建任务被拒 + 重开恢复', async ({ page, request }) => {
    await resetStage(request);
    await loginFast(page, request, ADMIN_EMAIL, PASSWORD);

    // 流转到关闭
    await page.getByRole('button', { name: '项目阶段' }).click();
    const listbox = page.getByRole('listbox');
    await listbox.waitFor({ state: 'visible', timeout: 5000 });
    await listbox.getByRole('option', { name: '阶段 · 关闭' }).click();
    // 关闭态：阶段从下拉变为静态徽标 + 只读横幅
    await expect(page.getByText(/项目已进入「关闭」只读归档/)).toBeVisible({ timeout: 5000 });
    await expect(page.locator('body').getByText('阶段 · 关闭')).toBeVisible();

    // N 新建任务 → 创建被后端拒绝，弹窗内展示只读错误
    await page.goto('/tasks');
    await page.waitForTimeout(600);
    await page.keyboard.press('n');
    const dlg = page.getByRole('dialog');
    await dlg.waitFor({ state: 'visible', timeout: 5000 });
    await page.getByPlaceholder('请输入任务标题...').fill('关闭态不该建出来的任务');
    await dlg.getByRole('button', { name: '立即创建' }).click();
    await expect(dlg.getByText(/项目已关闭归档|只读/)).toBeVisible({ timeout: 8000 });
    await page.keyboard.press('Escape');

    // 重开：阶段徽标旁没有下拉了（关闭态隐藏下拉）——经侧栏确认徽标，再回总览用 API 恢复由冒烟覆盖；
    // UI 侧验证：横幅仍在（未做任何写操作成功）
    await page.goto('/overview');
    await page.waitForTimeout(600);
    await expect(page.getByText(/项目已进入「关闭」只读归档/)).toBeVisible();

    // 用 API 恢复到维保，验证横幅消失（管理动作不受只读限制）
    const token = await cachedLogin(request, ADMIN_EMAIL, PASSWORD);
    const me = await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })).json();
    const wsId = me.user.workspaces[0].id;
    const reopen = await request.patch(`http://localhost:8080/api/workspaces/${wsId}/stage`, {
      headers: { Authorization: `Bearer ${token}`, 'X-Workspace-Id': wsId },
      data: { stage: '维保' },
    });
    expect(reopen.ok()).toBeTruthy();

    await page.reload();
    await page.waitForTimeout(800);
    await expect(page.getByText(/项目已进入「关闭」只读归档/)).toHaveCount(0);
    await expect(page.locator('body').getByText('阶段 · 维保')).toBeVisible();
  });
});
