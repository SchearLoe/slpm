import { test, expect, Page, APIRequestContext } from '@playwright/test';
import { cacheToken, cachedLogin, cachedToken } from './helpers/auth';

/**
 * R2.0 专属回归：任务关注（详情面板按钮 + 我关注的筛选 + 关注动态通知）、
 * 文件/知识库回收站（软删 → 恢复）、设置页工作日历（节假日维护）。
 * 前置：后端 8080 + 前端 3000 已启动。
 *
 * 注意：认证接口有每分钟 10 次的限流，本文件全部用例共用一个账号
 * （API 注册一次 + token 缓存复用），避免全量回归时触发 authLimiter。
 */

const PASSWORD = process.env.E2E_PASSWORD ?? ['e2e', '12345'].join('');
const ROLE_PASSWORD = ['Test', '1234'].join('');

let seq = 0;
const unique = (p: string) => `${p}_r2_${Date.now().toString(36)}_${++seq}`;

// 本文件共用的测试账号（首个用例注册，后续 loginFast 复用）
const SHARED_EMAIL = `r2shared_${Date.now().toString(36)}@test.local`;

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

/** 共用账号：首次 API 注册（占 1 次认证配额），之后全部走 token 缓存 */
async function ensureSharedLogin(page: Page, request: APIRequestContext) {
  if (!cachedToken(SHARED_EMAIL)) {
    const res = await request.post('http://localhost:8080/api/auth/register', {
      data: { email: SHARED_EMAIL, password: PASSWORD, name: 'R2共用用户' },
    });
    if (!res.ok()) throw new Error(`register failed: ${res.status()}`);
    const data = await res.json();
    cacheToken(SHARED_EMAIL, data.token);
  }
  await loginFast(page, request, SHARED_EMAIL, PASSWORD);
}

/** 新建任务（N 快捷键优先，兜底点按钮） */
async function createTaskViaUI(page: Page, title: string) {
  await page.keyboard.press('n');
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 5000 });
  await page.getByPlaceholder(/任务标题|标题/).first().fill(title);
  await dlg.getByRole('button', { name: /创建|确定/ }).click();
  await dlg.waitFor({ state: 'hidden', timeout: 8000 });
  await page.waitForTimeout(400);
}

/** 选中看板中标题匹配的任务卡片，让右侧详情面板打开（精确到卡片行，避免外层容器误点） */
async function selectTask(page: Page, title: string) {
  await page.locator('.board-body .cursor-pointer', { hasText: title }).first().click();
  const heading = page.getByRole('heading', { name: title });
  await heading.waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(300);
}

test.describe('R2.0 任务关注', () => {
  test('详情面板关注按钮：创建者默认已关注，可取消再关注', async ({ page, request }) => {
    await ensureSharedLogin(page, request);
    const title = `R2关注任务_${unique('t')}`;
    await createTaskViaUI(page, title);

    // 创建者自动关注 → 详情面板关注按钮为高亮态（emerald）
    await selectTask(page, title);
    const watchBtn = page.getByRole('button', { name: /取消关注/ });
    await expect(watchBtn).toBeVisible();
    await expect(watchBtn).toHaveClass(/text-emerald-300/);

    // 取消关注 → 按钮变灰（title 变为「关注任务（动态通知）」，完整匹配避免与任务标题/甘特条重名）
    await watchBtn.click();
    const unwatchedBtn = page.getByRole('button', { name: '关注任务（动态通知）' });
    await expect(unwatchedBtn).toBeVisible({ timeout: 5000 });
    await expect(unwatchedBtn).not.toHaveClass(/text-emerald-300/);

    // 再关注回来
    await unwatchedBtn.click();
    await expect(page.getByRole('button', { name: /取消关注/ })).toBeVisible({ timeout: 5000 });
  });

  test('「我关注的」筛选只显示已关注任务', async ({ page, request }) => {
    await ensureSharedLogin(page, request);
    const stamp = unique('f');
    const keep = `R2保留_${stamp}`;
    const drop = `R2移除_${stamp}`;
    await createTaskViaUI(page, keep);
    await createTaskViaUI(page, drop);

    // 两个任务默认都被创建者关注；取消对 drop 的关注
    await selectTask(page, drop);
    await page.getByRole('button', { name: /取消关注/ }).click();
    await expect(page.getByRole('button', { name: '关注任务（动态通知）' })).toBeVisible({ timeout: 5000 });

    // 我关注的 tab 只剩 keep（断言范围限定看板，右侧详情面板仍开着 drop 任务属正常）
    await page.getByRole('button', { name: '我关注的' }).click();
    await page.waitForTimeout(500);
    const board = page.locator('.board-body');
    await expect(board.getByText(keep)).toBeVisible();
    await expect(board.getByText(drop)).toHaveCount(0);
  });

  test('关注动态：被关注任务状态变更后铃铛出现「更新了任务」通知', async ({ request, page }) => {
    // 准备：PM 建任务，PO 关注，PM 改状态（API 造数，UI 验证通知）
    const tokenPm = await apiLogin(request, 'wang_pm@slpm.test');
    const tokenPo = await apiLogin(request, 'chen_po@slpm.test');
    const mePm = await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${tokenPm}` } })).json();
    const mePo = await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${tokenPo}` } })).json();
    // 取两人共有的工作区（种子账号各有自己的演示项目，需交集）
    const pmWs: string[] = mePm.user.workspaces.map((w: { id: string }) => w.id);
    const sharedWs = mePo.user.workspaces.find((w: { id: string }) => pmWs.includes(w.id));
    expect(sharedWs).toBeTruthy();
    const wsId = sharedWs.id;
    const title = `R2通知任务_${unique('n')}`;
    const createRes = await request.post('http://localhost:8080/api/tasks', {
      headers: { Authorization: `Bearer ${tokenPm}`, 'X-Workspace-Id': wsId },
      data: { title },
    });
    expect(createRes.ok()).toBeTruthy();
    const taskId = (await createRes.json()).task.id;

    const watchRes = await request.post(`http://localhost:8080/api/tasks/${taskId}/watch`, {
      headers: { Authorization: `Bearer ${tokenPo}`, 'X-Workspace-Id': wsId },
    });
    expect(watchRes.ok()).toBeTruthy();

    await request.patch(`http://localhost:8080/api/tasks/${taskId}`, {
      headers: { Authorization: `Bearer ${tokenPm}`, 'X-Workspace-Id': wsId },
      data: { status: '已延期' },
    });

    // PO 打开铃铛 → 出现「更新了任务」+ 该任务标题（未读优先排序，新通知在最前）
    await loginFast(page, request, 'chen_po@slpm.test');
    await page.getByRole('button', { name: /通知|铃铛|消息/ }).first().click();
    const modal = page.getByRole('dialog');
    await modal.waitFor({ state: 'visible', timeout: 5000 });
    await expect(modal.getByText(/更新了任务/).first()).toBeVisible({ timeout: 5000 });
    await expect(modal.getByText(new RegExp(title.replace(/[_[\]]/g, '\\$&'))).first()).toBeVisible();
  });
});

test.describe('R2.0 回收站', () => {
  test('文件：删除入回收站 → 恢复回主列表', async ({ page, request }) => {
    await ensureSharedLogin(page, request);
    await page.goto('/files');
    await page.waitForTimeout(800);

    // 上传一个小文本文件
    await page.getByRole('button', { name: /上传新文档/ }).click();
    const dlg = page.getByRole('dialog');
    await dlg.waitFor({ state: 'visible', timeout: 5000 });
    const name = `r2-file-${unique('file')}.txt`;
    await dlg.locator('input[type="file"]').setInputFiles({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from('R2 recycle bin e2e'),
    });
    await dlg.getByRole('button', { name: /确认上传/ }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    await page.waitForTimeout(500);
    await expect(page.getByText(name)).toBeVisible();

    // 删除 → 确认弹窗是「移入回收站」语义
    const card = page.locator('div').filter({ has: page.getByText(name) }).filter({ has: page.getByRole('button', { name: '预览' }) }).last();
    await card.getByRole('button').first().click(); // ⋯ 菜单
    await page.getByRole('button', { name: '删除' }).click();
    const confirm = page.getByRole('dialog').filter({ hasText: '删除该文档' });
    await expect(confirm.getByRole('button', { name: '移入回收站' })).toBeVisible();
    await confirm.getByRole('button', { name: '移入回收站' }).click();
    await page.waitForTimeout(600);
    await expect(page.getByText(name)).toHaveCount(0);

    // 回收站 → 恢复（用 title 定位工具栏按钮，避开确认弹窗「移入回收站」按钮的歧义）
    await page.locator('button[title*="回收站"]').click();
    const trash = page.getByRole('dialog').filter({ hasText: '文档回收站' });
    await trash.getByText(name).waitFor({ state: 'visible', timeout: 5000 });
    await trash.getByRole('button', { name: /恢复/ }).click();
    await page.waitForTimeout(600);
    await trash.getByText('回收站是空的').waitFor({ state: 'visible', timeout: 5000 });
    await trash.getByRole('button', { name: '关闭' }).last().click();
    await expect(page.getByText(name)).toBeVisible();
  });

  test('知识库：删除入回收站 → 恢复', async ({ page, request }) => {
    await ensureSharedLogin(page, request);
    await page.goto('/knowledge');
    await page.waitForTimeout(800);

    const title = `R2回收站文章_${unique('kb')}`;
    await page.getByRole('button', { name: /发布文章/ }).first().click();
    const dlg = page.getByRole('dialog', { name: '发布知识库文章' });
    await dlg.waitFor({ state: 'visible', timeout: 5000 });
    await dlg.getByPlaceholder('文章标题').fill(title);
    await dlg.getByRole('button', { name: '发布', exact: true }).click();
    // 发布成功后自动打开文章详情弹窗（第二个 dialog）
    const detail = page.getByRole('dialog', { name: title });
    await detail.waitFor({ state: 'visible', timeout: 8000 });

    // 删除（移入回收站语义）
    await detail.getByRole('button', { name: /删除/ }).click();
    const confirm = page.getByRole('dialog').filter({ hasText: '删除这篇知识库文章' });
    await expect(confirm.getByRole('button', { name: '移入回收站' })).toBeVisible();
    await confirm.getByRole('button', { name: '移入回收站' }).click();
    await page.waitForTimeout(600);

    // 回收站 → 恢复
    await page.getByRole('button', { name: /回收站/ }).first().click();
    const trash = page.getByRole('dialog').filter({ hasText: '知识库回收站' });
    await trash.getByText(title).waitFor({ state: 'visible', timeout: 5000 });
    await trash.getByRole('button', { name: /恢复/ }).click();
    await page.waitForTimeout(600);
    await trash.getByText('回收站是空的').waitFor({ state: 'visible', timeout: 5000 });
    await trash.getByRole('button', { name: '关闭' }).last().click();
    await expect(page.getByText(title).first()).toBeVisible();
  });
});

test.describe('R2.0 工作日历', () => {
  test('设置页维护节假日：添加 → 列表可见 → 删除', async ({ page, request }) => {
    await ensureSharedLogin(page, request);
    await page.goto('/settings');
    await page.waitForTimeout(600);

    await page.getByRole('button', { name: '工作日历' }).click();
    await page.getByText(/甘特图时长统计与拖拽平移/).waitFor({ state: 'visible', timeout: 5000 });

    // 添加一个节假日（未来某天，避开真实数据）
    const future = new Date(Date.now() + 30 * 86400000);
    const dateStr = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, '0')}-${String(future.getDate()).padStart(2, '0')}`;
    await page.locator('input[type="date"]').fill(dateStr);
    await page.getByPlaceholder(/名称/).fill('R2 测试假日');
    await page.getByRole('button', { name: /添加节假日/ }).click();
    await expect(page.getByText('R2 测试假日')).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(dateStr)).toBeVisible();

    // 删除
    const row = page.locator('div').filter({ has: page.getByText('R2 测试假日') }).last();
    await row.getByRole('button', { name: '删除' }).click();
    await expect(page.getByText('R2 测试假日')).toHaveCount(0, { timeout: 5000 });
  });

  test('甘特条 tooltip 展示工作日口径', async ({ page, request }) => {
    await ensureSharedLogin(page, request);
    // 建带起止日期的任务（今天 → 5 个自然日后）
    const token = await apiLogin(request, SHARED_EMAIL, PASSWORD);
    const me = await (await request.get('http://localhost:8080/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })).json();
    const wsId = me.user.workspaces[0].id;
    const start = new Date();
    const end = new Date(Date.now() + 5 * 86400000);
    const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19) + 'Z';
    const res = await request.post('http://localhost:8080/api/tasks', {
      headers: { Authorization: `Bearer ${token}`, 'X-Workspace-Id': wsId },
      data: { title: `R2甘特任务_${unique('g')}`, startDate: iso(start), deadline: iso(end) },
    });
    expect(res.ok()).toBeTruthy();

    await page.goto('/tasks');
    await page.waitForTimeout(800);
    // 甘特条（可拖拽 cursor-grab）才带 title tooltip；左侧任务名按钮没有
    const bar = page.locator('button.cursor-grab', { hasText: /R2甘特任务/ }).first();
    await expect(bar).toBeVisible({ timeout: 5000 });
    const tooltip = await bar.getAttribute('title');
    expect(tooltip).toContain('个工作日');
  });
});
