import { test, expect, APIRequestContext, Page } from '@playwright/test';
import { cacheToken, cachedLogin, cachedToken } from './helpers/auth';
import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * R2.4 + R2.0 收尾回归：
 * 1) 工时汇总三级可见性（PM/Admin 全员 / 部门主管本人+本部门 / 普通成员仅自己）；
 * 2) 审计日志全局视图按项目筛选；
 * 3) 节假日批量导入（UI）。
 * 前置：后端 8080 + 前端 3000 已启动。
 */

const PASSWORD = process.env.E2E_PASSWORD ?? ['e2e', '12345'].join('');
const ADMIN_EMAIL = 'r22-admin@test.local'; // 复用固定 system_admin（已缓存）
const B_EMAIL = 'r24-leader@test.local'; // 部门主管（dev 角色）
const C_EMAIL = 'r24-member@test.local'; // 普通成员（dev 角色）

const tokenCacheLocal = new Map<string, boolean>();

/** 固定邮箱账号：缓存 token 须经 /auth/me 校验（JWT 7 天过期，旧缓存会 401）；失效先登录、再注册兜底 */
async function ensureUser(request: APIRequestContext, email: string, name: string): Promise<string> {
  const cached = cachedToken(email);
  if (cached) {
    const me = await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${cached}` } }).catch(() => null);
    if (me?.ok()) return cached;
  }
  const loginRes = await request.post('http://localhost:8080/api/auth/login', { data: { email, password: PASSWORD } });
  if (loginRes.ok()) {
    const data = await loginRes.json();
    cacheToken(email, data.token);
    return data.token;
  }
  const res = await request.post('http://localhost:8080/api/auth/register', {
    data: { email, password: PASSWORD, name },
  });
  if (!res.ok()) throw new Error(`register failed: ${res.status()}`);
  const data = await res.json();
  cacheToken(email, data.token);
  return data.token;
}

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

/** 邀请成员进工作区（已是成员则忽略 409） */
async function ensureMember(request: APIRequestContext, adminToken: string, wsId: string, email: string, role: string) {
  const res = await request.post(`http://localhost:8080/api/workspaces/${wsId}/members`, {
    headers: { Authorization: `Bearer ${adminToken}`, 'X-Workspace-Id': wsId },
    data: { email, role },
  });
  if (!res.ok() && res.status() !== 409) throw new Error(`invite failed: ${res.status()}`);
}

async function summary(request: APIRequestContext, token: string, wsId: string) {
  const res = await request.get('http://localhost:8080/api/timelogs/summary', {
    headers: { Authorization: `Bearer ${token}`, 'X-Workspace-Id': wsId },
  });
  expect(res.ok()).toBeTruthy();
  return res.json();
}

test.describe('R2.4 权限细化 + 节假日批量导入', () => {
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

  test('工时汇总三级可见性：self / department / all', async ({ request }) => {
    const adminToken = await cachedLogin(request, ADMIN_EMAIL, PASSWORD);
    const me = await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${adminToken}` } })).json();
    const wsId = me.user.workspaces[0].id;

    const bToken = await ensureUser(request, B_EMAIL, 'R24部门主管');
    const cToken = await ensureUser(request, C_EMAIL, 'R24普通成员');
    await ensureMember(request, adminToken, wsId, B_EMAIL, 'dev');
    await ensureMember(request, adminToken, wsId, C_EMAIL, 'dev');

    // 建部门：B 为主管、C 为成员（幂等：同名部门已存在则复用）
    const meB = await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${bToken}` } })).json();
    const meC = await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${cToken}` } })).json();
    const bId = meB.user.id;
    const cId = meC.user.id;
    const deptName = 'R24测试部门';
    const depts = await (await request.get('http://localhost:8080/api/departments', { headers: { Authorization: `Bearer ${adminToken}` } })).json();
    let dept = depts.departments.find((d: { name: string }) => d.name === deptName);
    if (!dept) {
      const res = await request.post('http://localhost:8080/api/departments', {
        headers: { Authorization: `Bearer ${adminToken}` },
        data: { name: deptName, leaderId: bId, memberIds: [cId] },
      });
      expect(res.ok()).toBeTruthy();
      dept = (await res.json()).department;
    } else {
      // 复用幂等：memberIds 为全量覆盖语义，其它套件（如 R3.2 冒烟）可能改写过该部门，
      // 这里无条件把主管/成员关系修复回用例预期，保证跨套件顺序无关。
      const fix = await request.patch(`http://localhost:8080/api/departments/${dept.id}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        data: { leaderId: bId, memberIds: [cId] },
      });
      expect(fix.ok()).toBeTruthy();
    }

    // C 在一个任务上登记工时
    const taskRes = await request.post('http://localhost:8080/api/tasks', {
      headers: { Authorization: `Bearer ${adminToken}`, 'X-Workspace-Id': wsId },
      data: { title: `R24工时任务_${Date.now().toString(36)}` },
    });
    expect(taskRes.ok()).toBeTruthy();
    const taskId = (await taskRes.json()).task.id;
    const logRes = await request.post('http://localhost:8080/api/timelogs', {
      headers: { Authorization: `Bearer ${cToken}`, 'X-Workspace-Id': wsId },
      data: { taskId, hours: 2 },
    });
    expect(logRes.ok()).toBeTruthy();

    // 普通成员 C：scope=self，排行只含自己（不含主管/管理员），byTask 含自己刚登记的任务
    // （固定账号跨轮留有历史工时，byTask 用包含断言而非全等）
    const sC = await summary(request, cToken, wsId);
    expect(sC.scope).toBe('self');
    expect(sC.members.some((m: { userId: string }) => m.userId === cId)).toBeTruthy();
    expect(sC.members.every((m: { userId: string }) => m.userId !== bId && m.userId !== me.user.id)).toBeTruthy();
    expect(sC.byTask.some((t: { taskId: string }) => t.taskId === taskId)).toBeTruthy();

    // 部门主管 B：scope=department，可见 C（本部门成员）；看不到管理员
    const sB = await summary(request, bToken, wsId);
    expect(sB.scope).toBe('department');
    expect(sB.members.some((m: { userId: string }) => m.userId === cId)).toBeTruthy();
    expect(sB.members.every((m: { userId: string }) => m.userId !== me.user.id)).toBeTruthy();

    // PM/Admin：scope=all，可见全部报工成员
    const sA = await summary(request, adminToken, wsId);
    expect(sA.scope).toBe('all');
    expect(sA.members.some((m: { userId: string }) => m.userId === cId)).toBeTruthy();
  });

  test('审计日志全局视图：附带项目列表 + 按项目筛选', async ({ request }) => {
    const adminToken = await cachedLogin(request, ADMIN_EMAIL, PASSWORD);
    const res = await request.get('http://localhost:8080/api/audit?scope=global', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(res.ok()).toBeTruthy();
    const data = await res.json();
    expect(Array.isArray(data.workspaces)).toBeTruthy();

    // 取一个项目筛选 → 返回日志的 workspaceId 全部一致
    const target = data.workspaces[0];
    if (target) {
      const filtered = await (await request.get(`http://localhost:8080/api/audit?scope=global&workspaceId=${target.id}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })).json();
      expect(filtered.logs.length).toBeGreaterThan(0);
      expect(filtered.logs.every((l: { workspaceId: string | null }) => l.workspaceId === target.id)).toBeTruthy();
    }
  });

  test('节假日批量导入：设置页粘贴多行 → 列表出现（幂等覆盖）', async ({ page, request }) => {
    await loginFast(page, request);
    await page.goto('/settings');
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: '工作日历' }).click();

    await page.getByRole('button', { name: '批量导入' }).click();
    const dlg = page.getByRole('dialog', { name: '批量导入节假日' });
    await dlg.waitFor({ state: 'visible', timeout: 5000 });
    // 未来日期避免与真实数据冲突；重跑覆盖同日期（幂等）
    const base = new Date(Date.now() + 120 * 86400000);
    const d = (offset: number) => {
      const x = new Date(base.getTime() + offset * 86400000);
      return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    };
    await dlg.locator('textarea').fill(`${d(0)} 元旦\n${d(1)} 春节\n${d(2)}`);
    await dlg.getByRole('button', { name: '导入', exact: true }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 8000 });
    await expect(page.getByText(/已导入 3 天/)).toBeVisible({ timeout: 5000 });
    await expect(page.getByText('元旦').first()).toBeVisible();

    // 再导入一次：同日期覆盖（created=0, updated=3）
    await page.getByRole('button', { name: '批量导入' }).click();
    await dlg.waitFor({ state: 'visible', timeout: 5000 });
    await dlg.locator('textarea').fill(`${d(0)} 元旦改\n${d(1)} 春节\n${d(2)}`);
    await dlg.getByRole('button', { name: '导入', exact: true }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 8000 });
    // 同轮两次导入的 toast 可能共存（文案相同），用 .first() 消除 strict 冲突
    await expect(page.getByText(/已导入 3 天（新增 0 · 覆盖 3）/).first()).toBeVisible({ timeout: 5000 });
    await expect(page.getByText('元旦改').first()).toBeVisible();

    // 清理：删除三条，避免污染其它用例的节假日列表断言
    const token = await cachedLogin(request, ADMIN_EMAIL, PASSWORD);
    const list = await (await request.get('http://localhost:8080/api/holidays', {
      headers: { Authorization: `Bearer ${token}`, 'X-Workspace-Id': (await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })).json()).user.workspaces[0].id },
    })).json();
    for (const h of list.holidays.filter((x: { name: string }) => ['元旦改', '春节'].includes(x.name))) {
      await request.delete(`http://localhost:8080/api/holidays/${h.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
    }
  });

  async function loginFast(page: Page, request: APIRequestContext) {
    const token = await cachedLogin(request, ADMIN_EMAIL, PASSWORD);
    await page.goto('/login');
    await page.evaluate((t) => localStorage.setItem('slpm_token', t), token);
    await page.goto('/tasks');
    await page.waitForTimeout(600);
  }
});
