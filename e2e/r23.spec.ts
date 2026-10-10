import { test, expect, Page, APIRequestContext } from '@playwright/test';
import { cacheToken, cachedLogin, cachedToken } from './helpers/auth';
import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * R2.3 专属回归：项目档案（合同要素）—— 总览页档案卡片 + 编辑弹窗 + 关闭态只读联动。
 * 前置：后端 8080 + 前端 3000 已启动。
 */

const PASSWORD = process.env.E2E_PASSWORD ?? ['e2e', '12345'].join('');
const ADMIN_EMAIL = 'r22-admin@test.local'; // 复用 r22 的固定管理员（已提权）

async function loginFast(page: Page, request: APIRequestContext, email: string, password: string) {
  const token = await cachedLogin(request, email, password);
  await page.goto('/login');
  await page.evaluate((t) => localStorage.setItem('slpm_token', t), token);
  await page.goto('/overview');
  await page.waitForTimeout(600);
}

/** 复用 r22 的提权方式：直连测试库（仅测试进程内使用） */
async function promoteToSystemAdmin(email: string) {
  const req = createRequire(path.join(process.cwd(), 'package.json'));
  const pkg = (...p: string[]) => path.resolve(process.cwd(), 'slpm-server', 'node_modules', ...p);
  req(pkg('dotenv')).config({ path: path.resolve(process.cwd(), 'slpm-server', '.env') });
  const { PrismaClient } = req(pkg('@prisma', 'client'));
  const prisma = new PrismaClient();
  try {
    const u = await prisma.user.findUnique({ where: { email }, select: { role: true } });
    if (u?.role !== 'system_admin') {
      await prisma.user.update({ where: { email }, data: { role: 'system_admin' } });
    }
  } finally {
    await prisma.$disconnect();
  }
}

test.describe('R2.3 项目档案', () => {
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

  test('档案卡片：编辑弹窗填写 → 卡片展示 → 清空恢复', async ({ page, request }) => {
    // 可重入：清掉上一轮遗留的档案，回到「未填写」初始态
    {
      const token = await cachedLogin(request, ADMIN_EMAIL, PASSWORD);
      const me = await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })).json();
      const wsId = me.user.workspaces[0].id;
      await request.patch(`http://localhost:8080/api/workspaces/${wsId}/profile`, {
        headers: { Authorization: `Bearer ${token}`, 'X-Workspace-Id': wsId },
        data: { clientName: '', contractNo: '', budgetPersonDays: null, projectManager: '', preSales: '' },
      });
    }
    await loginFast(page, request, ADMIN_EMAIL, PASSWORD);

    // 无档案时显示引导文案 + 编辑入口（PM/Admin）
    await expect(page.getByText(/尚未填写客户、合同与预算/)).toBeVisible({ timeout: 5000 });
    await page.getByRole('button', { name: '编辑档案' }).click();
    const dlg = page.getByRole('dialog', { name: '编辑项目档案' });
    await dlg.waitFor({ state: 'visible', timeout: 5000 });

    const stamp = Date.now().toString(36);
    const client = `某某客户_${stamp}`;
    await dlg.getByPlaceholder(/某某市公安厅/).fill(client);
    await dlg.getByPlaceholder(/HT-2026/).fill(`HT-E2E-${stamp}`);
    await dlg.getByPlaceholder(/如 120/).fill('88');
    await dlg.getByPlaceholder('姓名').first().fill('王项目经理');
    await dlg.getByRole('button', { name: '保存' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 8000 });

    await expect(page.getByText('项目档案已更新')).toBeVisible({ timeout: 5000 });
    // 卡片展示关键要素
    await expect(page.getByText(client)).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(`HT-E2E-${stamp}`)).toBeVisible();
    await expect(page.getByText('88 人天')).toBeVisible();

    // 清空：合同与预算置空后卡片不再显示
    await page.getByRole('button', { name: '编辑档案' }).click();
    await dlg.waitFor({ state: 'visible', timeout: 5000 });
    await dlg.getByPlaceholder(/HT-2026/).fill('');
    await dlg.getByPlaceholder(/如 120/).fill('');
    await dlg.getByRole('button', { name: '保存' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 8000 });
    await expect(page.getByText(`HT-E2E-${stamp}`)).toHaveCount(0, { timeout: 5000 });
    await expect(page.getByText('88 人天')).toHaveCount(0);
  });

  test('关闭态：编辑档案入口隐藏（只读归档）', async ({ page, request }) => {
    const token = await cachedLogin(request, ADMIN_EMAIL, PASSWORD);
    const me = await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })).json();
    const wsId = me.user.workspaces[0].id;
    const setStage = async (stage: string) => {
      await request.patch(`http://localhost:8080/api/workspaces/${wsId}/stage`, {
        headers: { Authorization: `Bearer ${token}`, 'X-Workspace-Id': wsId },
        data: { stage },
      });
    };

    await setStage('关闭');
    await loginFast(page, request, ADMIN_EMAIL, PASSWORD);
    // 关闭态：档案卡片仍展示（数据只读可见），但编辑入口隐藏
    await expect(page.getByText(/项目已进入「关闭」只读归档/)).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole('button', { name: '编辑档案' })).toHaveCount(0);

    await setStage('维保');
    await page.reload();
    await page.waitForTimeout(800);
    await expect(page.getByRole('button', { name: '编辑档案' })).toBeVisible();
  });
});
