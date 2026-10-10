/**
 * R2.3 API 冒烟：项目档案（合同要素）维护。
 * 运行：node scripts/r23-smoke.mjs（需后端已启动在 8080）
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

const W = await api('POST', '/auth/register', { body: { email: `r23w${ts}@test.local`, password: 'r23pass1234', name: 'R23项目主' } });
const B = await api('POST', '/auth/register', { body: { email: `r23b${ts}@test.local`, password: 'r23pass1234', name: 'R23成员' } });
check('注册 W/B', !!(W.data?.token && B.data?.token));
const tokenW = W.data.token;
const tokenB = B.data.token;
const wsW = W.data.user.workspaces[0].id;

const inv = await api('POST', `/workspaces/${wsW}/members`, { token: tokenW, wsId: wsW, body: { email: B.data.user.email, role: 'dev' } });
check('B 受邀进工作区（dev）', inv.status === 200 || inv.status === 201);

// ---- 权限 ----
const deny = await api('PATCH', `/workspaces/${wsW}/profile`, { token: tokenB, wsId: wsW, body: { clientName: '越权' } });
check('dev 维护档案被拒 403', deny.status === 403);

// ---- 保存与回读 ----
const save = await api('PATCH', `/workspaces/${wsW}/profile`, {
  token: tokenW, wsId: wsW,
  body: {
    clientName: '某某市公安厅',
    contractNo: 'HT-2026-001',
    budgetPersonDays: 120,
    planStart: '2026-01-01T00:00:00.000Z',
    planEnd: '2026-12-31T00:00:00.000Z',
    projectManager: '王项目',
    preSales: '陈产品',
  },
});
check('admin 保存档案', save.status === 200 && save.data.workspace?.clientName === '某某市公安厅', JSON.stringify(save.data));
check('预算人天落库', save.data.workspace?.budgetPersonDays === 120);

const list = await api('GET', '/workspaces', { token: tokenB });
const wsFromB = list.data.workspaces?.find((w) => w.id === wsW);
check('成员视角可读档案（列表返回档案字段）', wsFromB?.contractNo === 'HT-2026-001' && wsFromB?.preSales === '陈产品', JSON.stringify(wsFromB));

// ---- 清空（可空字段置 null）----
const clear = await api('PATCH', `/workspaces/${wsW}/profile`, { token: tokenW, wsId: wsW, body: { budgetPersonDays: null, contractNo: '' } });
check('预算/合同可清空', clear.status === 200 && clear.data.workspace?.budgetPersonDays === null && clear.data.workspace?.contractNo === '');

// ---- 校验 ----
const bad = await api('PATCH', `/workspaces/${wsW}/profile`, { token: tokenW, wsId: wsW, body: { budgetPersonDays: -5 } });
check('负数预算被拒 400', bad.status === 400);
const badDate = await api('PATCH', `/workspaces/${wsW}/profile`, { token: tokenW, wsId: wsW, body: { planStart: 'not-a-date' } });
check('非法日期被拒 400', badDate.status === 400);
const long = await api('PATCH', `/workspaces/${wsW}/profile`, { token: tokenW, wsId: wsW, body: { clientName: 'x'.repeat(121) } });
check('超长客户名被拒 400', long.status === 400);

// ---- 关闭态只读联动（R2.2 门禁） ----
await api('PATCH', `/workspaces/${wsW}/stage`, { token: tokenW, wsId: wsW, body: { stage: '关闭' } });
const denyClosed = await api('PATCH', `/workspaces/${wsW}/profile`, { token: tokenW, wsId: wsW, body: { clientName: '关闭态修改' } });
check('关闭态维护档案被拒 403（只读归档）', denyClosed.status === 403 && /关闭|只读/.test(denyClosed.data.error ?? ''), JSON.stringify(denyClosed.data));

console.log(`\n========== R2.3 冒烟结果：${passed} 通过 / ${failed} 失败 ==========`);
process.exit(failed > 0 ? 1 : 0);
