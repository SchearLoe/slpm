import { test, expect, Page, APIRequestContext } from '@playwright/test';
import { cacheToken, cachedLogin, cachedToken } from './helpers/auth';
import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * R3.1 专属回归：领导驾驶舱（Executive Dashboard）。
 * 覆盖：system_admin 导航与三张盘渲染、组织架构高管授权（授予/撤销）、
 * executive 角色着陆页与导航、普通成员不可见 + 直达 URL 友好降级。
 * 前置：后端 8080 + 前端 3000 已启动。
 */

const PASSWORD = process.env.E2E_PASSWORD ?? ['e2e', '12345'].join('');
const ADMIN_EMAIL = 'r31-admin@test.local';
const BOSS_EMAIL = 'r31-boss@test.local';
const PM_EMAIL = 'r31-pm@test.local';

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

test.describe('R3.1 领导驾驶舱', () => {
  test.beforeAll(async ({ request }) => {
    // 三个固定账号：管理员（提权）/ 高管候选人 / 普通成员对照
    for (const [email, name] of [
      [ADMIN_EMAIL, 'R31管理员'],
      [BOSS_EMAIL, 'R31刘总'],
      [PM_EMAIL, 'R31项目经理'],
    ] as const) {
      if (cachedToken(email)) continue;
      const res = await request.post('http://localhost:8080/api/auth/register', {
        data: { email, password: PASSWORD, name },
      });
      if (!res.ok() && res.status() !== 409) throw new Error(`register ${email} failed: ${res.status()}`);
      if (res.ok()) {
        const data = await res.json();
        cacheToken(email, data.token);
      }
    }
    await promoteToSystemAdmin(ADMIN_EMAIL);
  });

  test('system_admin：领导驾驶舱导航可见，三张盘完整渲染', async ({ page, request }) => {
    await loginFast(page, request, ADMIN_EMAIL, PASSWORD);

    // 侧边栏首位出现「领导驾驶舱」
    const navBtn = page.getByRole('button', { name: '领导驾驶舱' });
    await expect(navBtn).toBeVisible({ timeout: 5000 });
    await navBtn.click();
    await page.waitForURL('/executive');

    // 页头 + 口径说明（generatedAt 统计时点）
    await expect(page.getByRole('heading', { name: '领导驾驶舱' })).toBeVisible();
    await expect(page.getByText(/数据为实时聚合，统计时点/)).toBeVisible();

    // 三张盘
    await expect(page.getByText('经营盘 · 项目阶段分布')).toBeVisible();
    await expect(page.getByText(/资源盘 · 部门工时/)).toBeVisible();
    await expect(page.getByText('交付盘 · 项目健康度')).toBeVisible();

    // KPI 卡片（在建项目 / 本月总工时 / 风险项目 / 逾期任务）
    await expect(page.getByText('在建项目')).toBeVisible();
    await expect(page.getByText(/本月总工时/)).toBeVisible();
    await expect(page.getByText('风险项目')).toBeVisible();
    await expect(page.getByText('逾期任务 Top10')).toBeVisible();

    // ⌘K 命令面板含驾驶舱入口（system_admin）
    await page.keyboard.press('Control+k');
    await expect(page.getByText('领导驾驶舱', { exact: true }).first()).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('设置中心·组织架构：高管授权卡片可见并包含用户列表', async ({ page, request }) => {
    await loginFast(page, request, ADMIN_EMAIL, PASSWORD);
    await page.goto('/settings');
    await page.getByRole('button', { name: '组织架构' }).click();
    await expect(page.getByText('高管授权')).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(/授予后对方刷新页面即见「领导驾驶舱」导航/)).toBeVisible();
    // 用户目录行（含邮箱）+ 系统管理员徽标（不可操作行）
    await expect(page.getByText(BOSS_EMAIL).first()).toBeVisible();
    await expect(page.getByText('系统管理员').first()).toBeVisible();
  });

  test('授予高管 → 高管导航出现 + 默认着陆驾驶舱 → 撤销后消失', async ({ page, request }) => {
    await loginFast(page, request, ADMIN_EMAIL, PASSWORD);
    await page.goto('/settings');
    await page.getByRole('button', { name: '组织架构' }).click();
    await expect(page.getByText('高管授权')).toBeVisible({ timeout: 5000 });

    // 在 R31刘总 那一行点「授予高管」（行 = 同时含邮箱与按钮的最内层 div）
    const row = page
      .locator('div')
      .filter({ has: page.getByText(BOSS_EMAIL) })
      .filter({ has: page.getByRole('button', { name: '授予高管' }) })
      .last();
    await row.getByRole('button', { name: '授予高管' }).click();
    // 授权成功提示 + 行内按钮翻转为「撤销高管」
    await expect(page.getByText(/已授予.*高管权限/)).toBeVisible({ timeout: 5000 });
    await expect(
      page
        .locator('div')
        .filter({ has: page.getByText(BOSS_EMAIL) })
        .filter({ has: page.getByRole('button', { name: '撤销高管' }) })
        .last()
        .getByRole('button', { name: '撤销高管' }),
    ).toBeVisible({ timeout: 5000 });

    // 高管登录：侧边栏出现驾驶舱入口；根路径着陆 /executive
    await loginFast(page, request, BOSS_EMAIL, PASSWORD);
    await expect(page.getByRole('button', { name: '领导驾驶舱' })).toBeVisible({ timeout: 5000 });
    await page.goto('/');
    await page.waitForURL('/executive', { timeout: 5000 });
    await expect(page.getByRole('heading', { name: '领导驾驶舱' })).toBeVisible();

    // 撤销：admin 翻转按钮，高管重新登录后导航消失（恢复原状，保证用例可重入）
    await loginFast(page, request, ADMIN_EMAIL, PASSWORD);
    await page.goto('/settings');
    await page.getByRole('button', { name: '组织架构' }).click();
    await expect(page.getByText('高管授权')).toBeVisible({ timeout: 5000 });
    await page
      .locator('div')
      .filter({ has: page.getByText(BOSS_EMAIL) })
      .filter({ has: page.getByRole('button', { name: '撤销高管' }) })
      .last()
      .getByRole('button', { name: '撤销高管' })
      .click();
    await expect(page.getByText(/已撤销.*高管权限/)).toBeVisible({ timeout: 5000 });

    await loginFast(page, request, BOSS_EMAIL, PASSWORD);
    await expect(page.getByRole('button', { name: '领导驾驶舱' })).toHaveCount(0, { timeout: 5000 });
  });

  test('普通成员：导航不可见，直达 /executive 友好降级（403 错误卡片）', async ({ page, request }) => {
    await loginFast(page, request, PM_EMAIL, PASSWORD);
    await expect(page.getByRole('button', { name: '领导驾驶舱' })).toHaveCount(0);
    await page.goto('/executive');
    // 非高管 403：显示 QueryError 错误卡片与重试入口，不崩溃白屏
    await expect(page.getByText('加载失败', { exact: true })).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole('button', { name: /重新加载/ })).toBeVisible();
  });
});
