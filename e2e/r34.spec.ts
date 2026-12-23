import { test, expect, Page, APIRequestContext } from '@playwright/test';
import { cachedLogin } from './helpers/auth';

/**
 * R3.4 专属回归：客户门户（管理台 + 免登录客户端门户）。
 * 覆盖：PM 管理台三分区（分享链接生成/吊销/恢复、验收单创建、交付物开放开关）、
 * 客户门户免登录渲染与下载、在线确认验收（姓名回传）、无效/吊销 token 降级、
 * Dev 入口隐藏 + 直达兜底、system_admin ⌘K 入口。
 * 前置：后端 8080 + 前端 3000 已启动；测试世界含园区门禁系统（wang_pm=admin、li_dev=dev），
 * r31.spec 已注册 r31-admin@test.local（system_admin）。
 * 注意：wang_pm 管理数十个工作区，PortalPage 默认选中第一个（我的工作区），
 * 因此管理台用例必须先用「门户所属项目」选择器定位到园区门禁系统。
 */

const BASE = 'http://localhost:8080/api';
const PASSWORD = ['Test', '1234'].join('');
const ADMIN_PASSWORD = process.env.E2E_PASSWORD ?? ['e2e', '12345'].join('');
const ADMIN_EMAIL = 'r31-admin@test.local';
const PM_EMAIL = 'wang_pm@slpm.test';
const DEV_EMAIL = 'li_dev@slpm.test';
const WS_NAME = '园区门禁系统';

async function loginFast(page: Page, request: APIRequestContext, email: string, password: string) {
  const token = await cachedLogin(request, email, password);
  await page.goto('/login');
  await page.evaluate((t) => localStorage.setItem('slpm_token', t), token);
  await page.goto('/tasks');
  await page.waitForTimeout(700);
}

/** 切换工作区（侧栏分组下拉；r32/r33 同款交互） */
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

/** 管理台「门户所属项目」选择器定位（LiquidSelect：trigger=aria-label 按钮，选项 role=option） */
async function selectPortalProject(page: Page, name: string) {
  const pill = page.getByLabel('门户所属项目');
  if ((await pill.count()) === 0) return; // 只有一个受管项目时无选择器
  if (((await pill.textContent()) ?? '').includes(name)) return;
  await pill.click();
  await page.getByRole('option', { name }).first().click({ timeout: 5000 });
}

interface World {
  pmToken: string;
  wsId: string;
  fileId: string;
  shareToken: string;
  accId: string;
}

/** API 建世界：上传交付物并开放 → 建分享链接（7 天）→ 建验收单（关联交付物） */
async function setupWorld(request: APIRequestContext): Promise<World> {
  const pmToken = await cachedLogin(request, PM_EMAIL, PASSWORD);
  const H = { Authorization: `Bearer ${pmToken}`, 'Content-Type': 'application/json' };
  const me = await (await request.get(`${BASE}/auth/me`, { headers: H })).json();
  const ws = (me?.user?.workspaces ?? []).find((w: { name: string }) => w.name === WS_NAME);
  const wsId = ws.id as string;
  const WH = { ...H, 'X-Workspace-Id': wsId };

  // 预清理：上次失败运行可能残留的 r34-e2e 验收单 / 分享链接 / 交付物（保证世界干净、断言不串扰）
  const agg0 = await (await request.get(`${BASE}/workspaces/${wsId}/portal`, { headers: WH })).json();
  for (const a of agg0?.portal?.acceptances ?? []) {
    if (String(a.title ?? '').includes('r34-e2e')) {
      await request.delete(`${BASE}/workspaces/${wsId}/portal/acceptances/${a.id}`, { headers: WH });
    }
  }
  for (const s of agg0?.portal?.shares ?? []) {
    if (String(s.label ?? '').includes('r34-e2e')) {
      await request.delete(`${BASE}/workspaces/${wsId}/portal/shares/${s.id}`, { headers: WH });
    }
  }
  const fl0 = await (await request.get(`${BASE}/files`, { headers: WH })).json();
  for (const f of fl0?.files ?? []) {
    if (String(f.title ?? '').includes('r34-e2e')) {
      await request.delete(`${BASE}/files/${f.id}/purge`, { headers: WH });
    }
  }

  // 上传交付物（txt，白名单内）并标记客户可见 + 阶段=初验
  const up = await request.post(`${BASE}/files`, {
    headers: { Authorization: `Bearer ${pmToken}`, 'X-Workspace-Id': wsId },
    multipart: {
      file: { name: 'r34-e2e.txt', mimeType: 'text/plain', buffer: Buffer.from('r34-e2e-deliverable') },
      title: 'r34-e2e-交付物',
      category: '交付文档',
    },
  });
  const fileId = ((await up.json()) as { file: { id: string } }).file.id;
  await request.patch(`${BASE}/workspaces/${wsId}/portal/files/${fileId}`, {
    headers: WH,
    data: { portalVisible: true, stage: '初验' },
  });

  // 分享链接（7 天）
  const share = await request.post(`${BASE}/workspaces/${wsId}/portal/shares`, {
    headers: WH,
    data: { label: 'r34-e2e-链接', expiresDays: 7 },
  });
  const shareToken = ((await share.json()) as { share: { token: string } }).share.token;

  // 验收单（关联交付物）
  const acc = await request.post(`${BASE}/workspaces/${wsId}/portal/acceptances`, {
    headers: WH,
    data: { title: 'r34-e2e-验收单', stage: '初验', description: 'E2E 验收说明', fileIds: [fileId] },
  });
  const accId = ((await acc.json()) as { acceptance: { id: string } }).acceptance.id;

  return { pmToken, wsId, fileId, shareToken, accId };
}

/** 清理世界：删 r34-e2e 验收单与全部分享链接 → purge 交付物（DB + 磁盘） */
async function cleanupWorld(request: APIRequestContext, w: World) {
  const H = { Authorization: `Bearer ${w.pmToken}`, 'Content-Type': 'application/json', 'X-Workspace-Id': w.wsId };
  const agg = await (await request.get(`${BASE}/workspaces/${w.wsId}/portal`, { headers: H })).json();
  for (const a of agg?.portal?.acceptances ?? []) {
    if (String(a.title ?? '').includes('r34-e2e')) {
      await request.delete(`${BASE}/workspaces/${w.wsId}/portal/acceptances/${a.id}`, { headers: H });
    }
  }
  for (const s of agg?.portal?.shares ?? []) {
    await request.delete(`${BASE}/workspaces/${w.wsId}/portal/shares/${s.id}`, { headers: H });
  }
  await request.delete(`${BASE}/files/${w.fileId}/purge`, { headers: H });
}

test.describe('R3.4 客户门户', () => {
  test('PM 管理台：生成分享链接（自动复制地址）→ 吊销 → 恢复 → 删除', async ({ page, request }) => {
    await loginFast(page, request, PM_EMAIL, PASSWORD);
    await page.goto('/portal');

    // 顶栏标题 + 三分区工具条
    await expect(page.getByRole('heading', { name: '客户门户' })).toBeVisible({ timeout: 8000 });
    await expect(page.locator('[data-section-tab="shares"]')).toBeVisible();
    await expect(page.locator('[data-section-tab="acceptances"]')).toBeVisible();
    await expect(page.locator('[data-section-tab="files"]')).toBeVisible();
    await selectPortalProject(page, WS_NAME);

    // 生成链接（备注 + 默认永久）→ toast + 行内「有效」徽标
    await page.getByLabel('分享链接备注').fill('r34-e2e-GUI链接');
    await page.getByTestId('create-share').click();
    await expect(page.getByText(/分享链接已生成/)).toBeVisible({ timeout: 8000 });
    const row = page.locator('li', { hasText: 'r34-e2e-GUI链接' });
    await expect(row).toBeVisible();
    await expect(row.getByText('有效', { exact: true })).toBeVisible();

    // 吊销 → 已吊销；恢复 → 有效；删除 → 行消失
    await row.getByTitle('吊销链接').click();
    await expect(row.getByText('已吊销', { exact: true })).toBeVisible({ timeout: 5000 });
    await row.getByTitle('恢复链接').click();
    await expect(row.getByText('有效', { exact: true })).toBeVisible({ timeout: 5000 });
    await row.getByTitle('删除链接').click();
    await expect(row).toHaveCount(0, { timeout: 5000 });
  });

  test('PM 管理台：新建验收单（关联交付物）→ 待确认；交付物开放开关', async ({ page, request }) => {
    const world = await setupWorld(request);
    await loginFast(page, request, PM_EMAIL, PASSWORD);
    await page.goto('/portal');
    await expect(page.getByRole('heading', { name: '客户门户' })).toBeVisible({ timeout: 8000 });
    await selectPortalProject(page, WS_NAME);

    // 验收单分区：新建表单 → 标题 + 说明 + 关联交付物 chip → 创建
    await page.locator('[data-section-tab="acceptances"]').click();
    await page.getByTestId('create-acceptance').click();
    await page.getByLabel('验收单标题').fill('r34-e2e-GUI验收单');
    await page.getByLabel('验收说明').fill('GUI E2E 说明');
    await page.getByRole('button', { name: 'r34-e2e-交付物', exact: true }).click();
    await page.getByRole('button', { name: '创建', exact: true }).click();
    await expect(page.getByText('验收单已创建')).toBeVisible({ timeout: 8000 });
    const accRow = page.locator('li', { hasText: 'r34-e2e-GUI验收单' });
    await expect(accRow).toBeVisible();
    await expect(accRow.getByText('待确认', { exact: true })).toBeVisible();
    await expect(accRow.getByText(/关联交付物：r34-e2e-交付物/)).toBeVisible();

    // 交付物开放分区：已开放 → 点击隐藏（未开放 + toast）→ 点击开放（已开放）
    await page.locator('[data-section-tab="files"]').click();
    const fileRow = page.locator('li', { hasText: 'r34-e2e-交付物' });
    await expect(fileRow).toBeVisible({ timeout: 8000 });
    await expect(fileRow.getByText('已开放', { exact: true })).toBeVisible(); // setupWorld 已开放
    await fileRow.getByTitle('点击对客户隐藏').click();
    await expect(fileRow.getByText('未开放', { exact: true })).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(/已对客户隐藏/)).toBeVisible();
    await fileRow.getByTitle('点击对客户开放').click();
    await expect(fileRow.getByText('已开放', { exact: true })).toBeVisible({ timeout: 5000 });

    await cleanupWorld(request, world);
  });

  test('客户门户：免登录渲染 → 交付物下载 → 在线确认验收（姓名回传）', async ({ page, request }) => {
    const world = await setupWorld(request);
    await page.goto(`/p/${world.shareToken}`);

    // 亮色独立布局：项目名 + 概况四卡
    await expect(page.getByRole('heading', { name: WS_NAME })).toBeVisible({ timeout: 8000 });
    await expect(page.getByText('整体进度')).toBeVisible();
    await expect(page.getByText('任务完成')).toBeVisible();
    await expect(page.getByText('里程碑完成')).toBeVisible();
    await expect(page.getByText('待验收单')).toBeVisible();

    // 阶段交付物：分组展示 + 下载（originalName 带 .txt；exact 避开「关联交付物：」段落）
    await expect(page.getByRole('heading', { name: '阶段交付物' })).toBeVisible();
    await expect(page.getByText('r34-e2e-交付物', { exact: true })).toBeVisible();
    const dl = page.waitForEvent('download', { timeout: 15000 });
    await page.getByRole('link', { name: /下载/ }).first().click();
    expect((await dl).suggestedFilename()).toMatch(/\.txt$/);

    // 验收中心：待确认 → 确认弹窗（姓名 + 备注）→ 已确认 + 签署人回显
    await expect(page.getByRole('heading', { name: '验收中心' })).toBeVisible();
    await page.getByRole('button', { name: /确认验收/ }).first().click();
    await expect(page.getByText(/确认验收 · r34-e2e-验收单/)).toBeVisible();
    await page.getByPlaceholder('请输入客户方签署人姓名').fill('张三客户');
    await page.getByPlaceholder('验收意见 / 遗留问题说明').fill('E2E 验收通过');
    await page.getByRole('button', { name: /提交确认/ }).click();
    await expect(page.getByText('已确认', { exact: true }).first()).toBeVisible({ timeout: 8000 });
    await expect(page.getByText(/签署人：/)).toBeVisible();
    await expect(page.getByText(/张三客户/).first()).toBeVisible();

    // 确认后无剩余「确认验收」入口（世界仅此一张验收单）
    await expect(page.getByRole('button', { name: /确认验收/ })).toHaveCount(0, { timeout: 5000 });

    await cleanupWorld(request, world);
  });

  test('无效 / 吊销 token：整页友好降级', async ({ page, request }) => {
    const world = await setupWorld(request);

    // 无效 token → 「门户链接不可用」+ 后端 message（不存在或已被删除）
    await page.goto('/p/00000000000000000000000000000000');
    await expect(page.getByRole('heading', { name: '门户链接不可用' })).toBeVisible({ timeout: 8000 });
    await expect(page.getByText(/不存在/)).toBeVisible();

    // 吊销全部链接 → 「分享链接已被吊销」
    const H = { Authorization: `Bearer ${world.pmToken}`, 'Content-Type': 'application/json', 'X-Workspace-Id': world.wsId };
    const agg = await (await request.get(`${BASE}/workspaces/${world.wsId}/portal`, { headers: H })).json();
    for (const s of agg?.portal?.shares ?? []) {
      await request.patch(`${BASE}/workspaces/${world.wsId}/portal/shares/${s.id}`, { headers: H, data: { revoked: true } });
    }
    await page.goto(`/p/${world.shareToken}`);
    await expect(page.getByRole('heading', { name: '门户链接不可用' })).toBeVisible({ timeout: 8000 });
    await expect(page.getByText(/吊销/)).toBeVisible();

    await cleanupWorld(request, world);
  });

  test('Dev：侧栏与 ⌘K 无入口 + 直达 /portal 兜底个人工作区', async ({ page, request }) => {
    await loginFast(page, request, DEV_EMAIL, PASSWORD);
    await switchWorkspace(page, WS_NAME);

    // 园区门禁系统（li_dev=dev）：侧栏与 ⌘K 均无客户门户
    await expect(page.locator('aside').getByText('客户门户', { exact: true })).toHaveCount(0);
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder('搜索页面、操作、快捷键…').fill('门户', { timeout: 5000 });
    await expect(page.getByText('无匹配命令')).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('Escape');

    // 直达 /portal：兜底到个人工作区（唯一 admin 项目）的客户门户
    await page.goto('/portal');
    await expect(page.getByRole('heading', { name: '客户门户' })).toBeVisible({ timeout: 8000 });
    await expect(page.getByText(/只读分享 \+ 在线验收/)).toBeVisible();
  });

  test('system_admin：⌘K 命令面板跳转客户门户', async ({ page, request }) => {
    await loginFast(page, request, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder('搜索页面、操作、快捷键…').fill('门户', { timeout: 5000 });
    await page.keyboard.press('Enter');
    await page.waitForURL('**/portal', { timeout: 5000 });
    await expect(page.getByRole('heading', { name: '客户门户' })).toBeVisible({ timeout: 8000 });
  });
});