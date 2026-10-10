import { test, expect, Page, APIRequestContext } from '@playwright/test';
import { cacheToken, cachedLogin, cachedToken } from './helpers/auth';
import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * R2.1 专属回归：组织架构（部门树管理）+ 协作页部门筛选/徽标 + 负责人选择器部门分组。
 * 前置：后端 8080 + 前端 3000 已启动。
 * 认证限流友好：本文件仅注册 1 个账号（API），其余复用种子账号 token 缓存。
 * system_admin 提权：直接经 slpm-server 的 Prisma 客户端写测试库（无 shell 子进程）。
 */

const PASSWORD = process.env.E2E_PASSWORD ?? ['e2e', '12345'].join('');
const ROLE_PASSWORD = ['Test', '1234'].join('');

const ADMIN_EMAIL = 'r21-admin@test.local'; // 固定邮箱：重跑时经磁盘 token 缓存复用，不重复注册
let adminToken: string | null = null;

async function apiLogin(request: APIRequestContext, email: string, password = ROLE_PASSWORD) {
  return cachedLogin(request, email, password);
}

async function loginFast(page: Page, request: APIRequestContext, email: string, password = ROLE_PASSWORD) {
  const token = await apiLogin(request, email, password);
  await page.goto('/login');
  await page.evaluate((t) => localStorage.setItem('slpm_token', t), token);
  await page.goto('/tasks');
  await page.waitForTimeout(600);
}

async function switchWorkspace(page: Page, name: string) {
  await page.getByRole('button', { name: /我的工作区|园区门禁系统|SLPM 核心研发/ }).first().click();
  await page.getByRole('button', { name: new RegExp(name) }).last().click();
  await page.waitForTimeout(600);
}

/** 把注册好的账号提升为 system_admin（组织管理测试前置；直连测试库，仅测试进程内使用） */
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

test.describe('R2.1 组织架构', () => {
  let deptName: string;
  // 协作页用例从成员接口解析出的徽标部门名（成员可能属于多个历史部门，动态解析才稳）
  let resolvedBadgeDept = '';

  test.beforeAll(async ({ request }) => {
    // 无缓存 token 时注册并提升 system_admin（重跑复用缓存账号，不占认证配额）
    if (!cachedToken(ADMIN_EMAIL)) {
      const res = await request.post('http://localhost:8080/api/auth/register', {
        data: { email: ADMIN_EMAIL, password: PASSWORD, name: 'R21组织管理员' },
      });
      if (!res.ok()) throw new Error(`register failed: ${res.status()}`);
      const data = await res.json();
      cacheToken(ADMIN_EMAIL, data.token);
      await promoteToSystemAdmin(ADMIN_EMAIL);
    }
    adminToken = await apiLogin(request, ADMIN_EMAIL, PASSWORD);
    deptName = `研发总部_${Date.now().toString(36)}`;
  });

  test('设置页组织架构：新建部门 → 树中可见 → 编辑分配成员 → 归档', async ({ page, request }) => {
    await loginFast(page, request, ADMIN_EMAIL, PASSWORD);
    await page.goto('/settings');
    await page.waitForTimeout(600);

    await page.getByRole('button', { name: '组织架构' }).click();
    await page.getByRole('button', { name: /新建部门/ }).first().waitFor({ state: 'visible', timeout: 5000 });

    // 新建根部门
    await page.getByRole('button', { name: /新建部门/ }).first().click();
    const dlg = page.getByRole('dialog', { name: '新建部门' });
    await dlg.waitFor({ state: 'visible', timeout: 5000 });
    await dlg.getByPlaceholder(/部门名称/).fill(deptName);
    await dlg.getByRole('button', { name: '保存' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 8000 });
    await expect(page.locator('.liquid-glass').getByText(deptName).first()).toBeVisible({ timeout: 5000 });
    await expect(page.getByText('0 人').first()).toBeVisible();

    // 编辑：把种子账号 chen_po / wang_pm 分配进该部门
    const row = page.locator('div').filter({ has: page.getByText(deptName) }).filter({ has: page.getByRole('button', { name: '编辑' }) }).last();
    await row.getByRole('button', { name: '编辑' }).click();
    const editDlg = page.getByRole('dialog', { name: '编辑部门' });
    await editDlg.waitFor({ state: 'visible', timeout: 5000 });
    await editDlg.getByPlaceholder('搜索姓名/邮箱').fill('chen_po');
    await editDlg.getByRole('checkbox').first().check();
    await editDlg.getByPlaceholder('搜索姓名/邮箱').fill('wang_pm');
    await editDlg.getByRole('checkbox').first().check();
    await editDlg.getByRole('button', { name: '保存' }).click();
    await editDlg.waitFor({ state: 'hidden', timeout: 8000 });
    await expect(page.getByText('2 人').first()).toBeVisible({ timeout: 5000 });

    // 归档一个临时部门：先建再归档，树中消失
    const tmpName = `临时组_${Date.now().toString(36)}`;
    await page.getByRole('button', { name: /新建部门/ }).first().click();
    const dlg2 = page.getByRole('dialog', { name: '新建部门' });
    await dlg2.waitFor({ state: 'visible', timeout: 5000 });
    await dlg2.getByPlaceholder(/部门名称/).fill(tmpName);
    await dlg2.getByRole('button', { name: '保存' }).click();
    await dlg2.waitFor({ state: 'hidden', timeout: 8000 });
    const tmpRow = page.locator('div').filter({ has: page.getByText(tmpName) }).filter({ has: page.getByRole('button', { name: '归档' }) }).last();
    await tmpRow.getByRole('button', { name: '归档' }).click();
    const confirm = page.getByRole('dialog').filter({ hasText: '归档这个部门' });
    await confirm.getByRole('button', { name: '归档', exact: true }).click();
    await expect(page.locator('.liquid-glass').getByText(tmpName)).toHaveCount(0, { timeout: 5000 });
  });

  test('协作页：部门徽标 + 部门筛选', async ({ page, request }) => {
    // 徽标显示成员「第一个主属部门」—— 用户可能被历史用例分进多个部门，
    // 因此从成员接口动态解析徽标实际会显示的部门名，而不是假设是本轮新建的部门。
    const token = adminToken!;
    const me = await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })).json();
    void me;
    const pmToken = await apiLogin(request, 'wang_pm@slpm.test');
    const pmMe = await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${pmToken}` } })).json();
    const ws = pmMe.user.workspaces.find((w: { name: string }) => w.name === '园区门禁系统');
    expect(ws).toBeTruthy();
    const membersRes = await (await request.get(`http://localhost:8080/api/workspaces/${ws.id}/members`, {
      headers: { Authorization: `Bearer ${pmToken}`, 'X-Workspace-Id': ws.id },
    })).json();
    const chen = membersRes.members.find((m: { email: string }) => m.email === 'chen_po@slpm.test');
    expect(chen?.departments?.length).toBeGreaterThan(0);
    const badgeDeptName = chen!.departments[0].name;

    await loginFast(page, request, 'wang_pm@slpm.test');
    await switchWorkspace(page, '园区门禁系统');
    await page.goto('/collaboration');
    await page.waitForTimeout(800);

    // chen_po 卡片出现部门徽标（其第一个主属部门）
    const badge = page.locator('span', { hasText: badgeDeptName }).first();
    await expect(badge).toBeVisible({ timeout: 5000 });

    // 部门筛选：选择徽标部门后，卡片只剩该部门成员（按钮可达名来自 aria-label「部门筛选」）
    await page.getByRole('button', { name: '部门筛选' }).click();
    await page.getByRole('option', { name: new RegExp(badgeDeptName) }).click();
    await page.waitForTimeout(500);
    await expect(page.locator('span', { hasText: badgeDeptName }).first()).toBeVisible();
    // 筛选后所有可见成员卡都属于该部门（本工作区 4 名成员中仅 chen_po/wang_pm 在该部门）
    const cards = page.locator('.grid h3');
    await expect(cards).toHaveCount(2, { timeout: 5000 });

    // 记录给下一个用例复用（选择器分组断言）
    resolvedBadgeDept = badgeDeptName;
  });

  test('负责人选择器按部门分组显示', async ({ page, request }) => {
    await loginFast(page, request, 'wang_pm@slpm.test');
    await switchWorkspace(page, '园区门禁系统');
    // N 打开新建任务弹窗 → 负责人下拉 → 分组头为部门名
    await page.keyboard.press('n');
    const dlg = page.getByRole('dialog');
    await dlg.waitFor({ state: 'visible', timeout: 5000 });
    const select = dlg.getByRole('button', { name: /默认指派给自己|负责人/ }).first();
    await select.click();
    const listbox = page.getByRole('listbox');
    await listbox.waitFor({ state: 'visible', timeout: 5000 });
    // 分组头包含成员的主属部门名（上一个用例已从接口解析）
    await expect(listbox.getByText(resolvedBadgeDept, { exact: true }).first()).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  });
});
