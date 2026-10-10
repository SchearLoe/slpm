/**
 * R2.2 API 冒烟：项目生命周期阶段流转（权限/审计/通知）+ 关闭态只读门禁。
 * 运行：node scripts/r22-smoke.mjs（需后端已启动在 8080）
 */
const BASE = 'http://localhost:8080/api';
const ts = Date.now();

let passed = 0;
let failed = 0;
function check(name, cond, extra = '') {
  if (cond) {
    passed++;
    console.log(`  ✅ ${name}`);
  } else {
    failed++;
    console.log(`  ❌ ${name} ${extra}`);
  }
}

async function api(method, path, { token, wsId, body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(wsId ? { 'X-Workspace-Id': wsId } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* blob */ }
  return { status: res.status, data };
}

// ---- 注册：W（工作区 admin）、P（受邀 pm）、B（受邀 dev）----
const W = await api('POST', '/auth/register', { body: { email: `r22w${ts}@test.local`, password: 'r22pass1234', name: 'R22项目主' } });
const P = await api('POST', '/auth/register', { body: { email: `r22p${ts}@test.local`, password: 'r22pass1234', name: 'R22经理' } });
const B = await api('POST', '/auth/register', { body: { email: `r22b${ts}@test.local`, password: 'r22pass1234', name: 'R22成员' } });
check('注册 W/P/B', !!(W.data?.token && P.data?.token && B.data?.token));
const wsW = W.data.user.workspaces[0].id;

for (const u of [P, B]) {
  const role = u === P ? 'pm' : 'dev';
  const inv = await api('POST', `/workspaces/${wsW}/members`, {
    token: W.data.token, wsId: wsW, body: { email: u.data.user.email, role },
  });
  if (!(inv.status === 200 || inv.status === 201)) check('邀请成员', false, JSON.stringify(inv.data));
}
check('邀请 P(pm)/B(dev) 进工作区', true);

// ==================== 阶段流转 ====================
console.log('\n--- 阶段流转 ---');

const list = await api('GET', '/workspaces', { token: W.data.token });
check('工作区列表返回初始阶段「立项」', list.data.workspaces?.[0]?.stage === '立项', JSON.stringify(list.data.workspaces?.[0]));

const devTry = await api('PATCH', `/workspaces/${wsW}/stage`, { token: B.data.token, wsId: wsW, body: { stage: '开发' } });
check('dev 流转被拒 403', devTry.status === 403, `${devTry.status}`);

const badStage = await api('PATCH', `/workspaces/${wsW}/stage`, { token: W.data.token, wsId: wsW, body: { stage: '不存在的阶段' } });
check('非法阶段被拒 400', badStage.status === 400);

const dev2 = await api('PATCH', `/workspaces/${wsW}/stage`, { token: P.data.token, wsId: wsW, body: { stage: '开发' } });
check('pm 流转 立项→开发', dev2.status === 200 && dev2.data.changed === true && dev2.data.workspace?.stage === '开发', JSON.stringify(dev2.data));

const same = await api('PATCH', `/workspaces/${wsW}/stage`, { token: P.data.token, wsId: wsW, body: { stage: '开发' } });
check('同阶段重复流转 no-op', same.status === 200 && same.data.changed === false);

const list2 = await api('GET', '/workspaces', { token: B.data.token });
const wsFromB = list2.data.workspaces?.find((w) => w.id === wsW);
check('成员视角工作区阶段已更新', wsFromB?.stage === '开发', JSON.stringify(list2.data.workspaces?.map((w) => ({ id: w.id, stage: w.stage }))));

// 审计
const audit = await api('GET', '/audit?scope=workspace', { token: W.data.token, wsId: wsW });
const stageAudit = audit.data.logs?.find((l) => l.action === 'workspace_stage_change');
check('审计记录 workspace_stage_change（含 from→to）', !!stageAudit && /开发/.test(stageAudit.target), stageAudit?.target);

// 通知：B（非操作者）收到 system 通知
const bNotif = await api('GET', '/notifications', { token: B.data.token });
const stageNotif = bNotif.data.notifications?.find((n) => n.type === 'system' && /阶段/.test(n.title));
check('成员收到阶段流转通知', !!stageNotif, JSON.stringify(bNotif.data.notifications?.slice(0, 2)));
const pNotif = await api('GET', '/notifications', { token: P.data.token });
check('操作者本人不收通知', !pNotif.data.notifications?.some((n) => /阶段/.test(n.title)));

// ==================== 关闭态只读门禁 ====================
console.log('\n--- 关闭态只读门禁 ---');

const close = await api('PATCH', `/workspaces/${wsW}/stage`, { token: W.data.token, wsId: wsW, body: { stage: '关闭' } });
check('流转到「关闭」', close.status === 200 && close.data.workspace?.stage === '关闭');

const taskDeny = await api('POST', '/tasks', { token: W.data.token, wsId: wsW, body: { title: '关闭态任务' } });
check('关闭态新建任务被拒 403', taskDeny.status === 403 && /关闭|只读/.test(taskDeny.data.error ?? ''), JSON.stringify(taskDeny.data));
const artDeny = await api('POST', '/articles', { token: W.data.token, wsId: wsW, body: { title: '关闭态文章' } });
check('关闭态发文章被拒 403', artDeny.status === 403);
const tlDeny = await api('POST', '/timelogs', { token: W.data.token, wsId: wsW, body: { taskId: 'x', hours: 1 } });
check('关闭态登记工时被拒 403', tlDeny.status === 403);
const readOk = await api('GET', '/tasks', { token: W.data.token, wsId: wsW });
check('关闭态读取正常（GET 放行）', readOk.status === 200);

const reopen = await api('PATCH', `/workspaces/${wsW}/stage`, { token: W.data.token, wsId: wsW, body: { stage: '维保' } });
check('关闭态下仍可流转阶段（管理动作豁免）', reopen.status === 200 && reopen.data.workspace?.stage === '维保', JSON.stringify(reopen.data));

const taskOk = await api('POST', '/tasks', { token: W.data.token, wsId: wsW, body: { title: '重开后的任务' } });
check('恢复非关闭态后可正常写', taskOk.status === 201);

console.log(`\n========== R2.2 冒烟结果：${passed} 通过 / ${failed} 失败 ==========`);
process.exit(failed > 0 ? 1 : 0);
