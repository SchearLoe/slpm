// R3.2 API 冒烟：合同额/回款节点/成本聚合/驾驶舱经营盘（本地测试库，跑完清理）
const BASE = 'http://localhost:8080/api';
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('ok', name); }
  else { fail++; console.log('FAIL', name, extra); }
};

const login = async (email, password = 'Test1234') => {
  const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return (await r.json()).token;
};

// 场景：用既有四角色世界（园区门禁系统，wang_pm 是 admin）
const pmToken = await login('wang_pm@slpm.test');
const devToken = await login('li_dev@slpm.test');
const H = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });

// 找园区门禁系统
const me = await (await fetch(`${BASE}/auth/me`, { headers: H(pmToken) })).json();
const ws = me.user.workspaces.find((w) => w.name === '园区门禁系统');
const wsId = ws.id;
const WH = { ...H(pmToken), 'X-Workspace-Id': wsId };

// 1) Dev 读合同（成员可读）
const devMe = await (await fetch(`${BASE}/auth/me`, { headers: H(devToken) })).json();
const devWs = devMe.user.workspaces.find((w) => w.name === '园区门禁系统');
const devRes = await fetch(`${BASE}/workspaces/${wsId}/contract`, { headers: { ...H(devToken), 'X-Workspace-Id': devWs.id } });
ok(devRes.status === 200, 'Dev 成员可读合同');

// 2) PM 设置合同额
const setRes = await fetch(`${BASE}/workspaces/${wsId}/contract`, { method: 'PATCH', headers: WH, body: JSON.stringify({ contractAmount: 1200000 }) });
ok(setRes.ok, 'PM 设置合同额 120 万');

// 2.5) 清理历史节点（保证脚本可重入）
const prev = (await (await fetch(`${BASE}/workspaces/${wsId}/contract`, { headers: WH })).json()).contract;
for (const n of prev.nodes) {
  await fetch(`${BASE}/workspaces/${wsId}/payments/${n.id}`, { method: 'DELETE', headers: WH });
}

// 3) Dev 写合同 → 403
const devWrite = await fetch(`${BASE}/workspaces/${wsId}/contract`, { method: 'PATCH', headers: { ...H(devToken), 'X-Workspace-Id': devWs.id }, body: JSON.stringify({ contractAmount: 1 }) });
ok(devWrite.status === 403, 'Dev 写合同 403');

// 4) 建三个回款节点（签约 30% / 上线 40% / 终验 30%）
const mk = async (name, amount, dueDate) => {
  const r = await fetch(`${BASE}/workspaces/${wsId}/payments`, { method: 'POST', headers: WH, body: JSON.stringify({ name, amount, dueDate }) });
  return r.json();
};
const d1 = new Date(Date.now() - 10 * 86400000).toISOString();
const d2 = new Date(Date.now() + 5 * 86400000).toISOString();
const n1 = (await mk('签约款', 360000, d1)).node;
const n2 = (await mk('上线款', 480000, d2)).node;
const n3 = (await mk('终验款', 360000, null)).node;
ok(n1 && n2 && n3, '创建三个回款节点');

// 5) 签约款到账登记
const paid = await fetch(`${BASE}/workspaces/${wsId}/payments/${n1.id}/paid`, { method: 'POST', headers: WH, body: JSON.stringify({ paidAt: new Date().toISOString() }) });
const paidNode = (await paid.json()).node;
ok(paidNode.status === 'paid', '签约款到账 → paid');
ok(paidNode.paidAt !== null, 'paidAt 已写入');

// 6) GET contract：summary.progress = 36/120 = 30%；上线款 pending（5 天内到期）；无 overdue
const c1 = (await (await fetch(`${BASE}/workspaces/${wsId}/contract`, { headers: WH })).json()).contract;
ok(c1.summary.planned === 1200000, `计划回款 120 万（实际 ${c1.summary.planned}）`);
ok(c1.summary.received === 360000, `已回款 36 万（实际 ${c1.summary.received}）`);
ok(c1.summary.progress === 30, `回款进度 30%（实际 ${c1.summary.progress}）`);
const n2s = c1.nodes.find((n) => n.id === n2.id);
ok(n2s.status === 'pending', '上线款 5 天内到期 → pending（提醒阈值内但未逾期）');

// 7) 撤销到账 → pending
const unpaid = (await (await fetch(`${BASE}/workspaces/${wsId}/payments/${n1.id}/paid`, { method: 'POST', headers: WH, body: JSON.stringify({ paidAt: null }) })).json()).node;
ok(unpaid.status === 'overdue', '撤销到账 + dueDate 已过 → overdue');
// 恢复到账
await fetch(`${BASE}/workspaces/${wsId}/payments/${n1.id}/paid`, { method: 'POST', headers: WH, body: JSON.stringify({ paidAt: new Date().toISOString() }) });

// 8) 参数校验：负金额 / 空名称 → 400
const bad1 = await fetch(`${BASE}/workspaces/${wsId}/payments`, { method: 'POST', headers: WH, body: JSON.stringify({ name: '', amount: 100 }) });
const bad2 = await fetch(`${BASE}/workspaces/${wsId}/payments`, { method: 'POST', headers: WH, body: JSON.stringify({ name: 'x', amount: -5 }) });
ok(bad1.status === 400 && bad2.status === 400, '非法节点参数 400');

// 9) 到期提醒去重：连续两次 GET，第二次不再产生新通知
const notifCount = async () => {
  const r = await fetch(`${BASE}/notifications?limit=100`, { headers: H(pmToken) });
  const d = await r.json();
  return (d.notifications ?? d ?? []).filter((n) => (n.title || '').includes('回款')).length;
};
await fetch(`${BASE}/workspaces/${wsId}/contract`, { headers: WH });
const c1n = await notifCount();
await fetch(`${BASE}/workspaces/${wsId}/contract`, { headers: WH });
const c2n = await notifCount();
ok(c1n > 0, `到期提醒已产生（${c1n} 条）`);
ok(c2n === c1n, `3 天内去重生效（${c1n} → ${c2n}）`);

// 10) 成本聚合：给专用「研发部」设单价（需 system_admin；不得碰其它部门，memberIds 是全量覆盖语义）
const adminToken = await login('admin@slpm.local', 'SYRi2yiyoaQR');
const deptRes = await (await fetch(`${BASE}/departments`, { headers: H(adminToken) })).json();
let dept = deptRes.departments.find((d) => d.name === '研发部');
if (!dept) {
  const cr = await fetch(`${BASE}/departments`, { method: 'POST', headers: H(adminToken), body: JSON.stringify({ name: '研发部' }) });
  dept = (await cr.json()).department;
}
const deptId = dept.id;
// Dev 加入研发部（isPrimary）+ 设单价 200 元/工时
const upd = await fetch(`${BASE}/departments/${deptId}`, { method: 'PATCH', headers: H(adminToken), body: JSON.stringify({ costRate: 200, memberIds: [devMe.user.id] }) });
ok(upd.ok, '研发部设成本单价 200 元/工时 + Dev 归属');

// Dev 登记工时 2h（找一个任务；POST /api/timelogs，taskId 在 body）
const tasks = (await (await fetch(`${BASE}/tasks?pageSize=5`, { headers: { ...H(devToken), 'X-Workspace-Id': devWs.id } })).json()).tasks;
if (tasks.length) {
  const tl = await fetch(`${BASE}/timelogs`, { method: 'POST', headers: { ...H(devToken), 'X-Workspace-Id': devWs.id }, body: JSON.stringify({ taskId: tasks[0].id, date: new Date().toISOString().slice(0, 10), hours: 2, note: 'R3.2 成本冒烟' }) });
  ok(tl.status === 201 || tl.ok, `Dev 登记工时 2h（status=${tl.status}）`);
  const costRes = await (await fetch(`${BASE}/workspaces/${wsId}/cost`, { headers: { ...H(pmToken), 'X-Workspace-Id': wsId } })).json();
  const expected = 2 * 200;
  ok(costRes.cost.totalCost >= expected, `成本合计含 ${expected} 元（实际 ${costRes.cost.totalCost}）`);
  ok(costRes.cost.byMember.some((m) => m.name === '李开发' && m.rate === 200), '成员成本表含李开发 × 单价 200');
  // Dev 读成本 → 403
  const devCost = await fetch(`${BASE}/workspaces/${wsId}/cost`, { headers: { ...H(devToken), 'X-Workspace-Id': devWs.id } });
  ok(devCost.status === 403, 'Dev 读人力成本 403');
} else {
  console.log('SKIP 工时成本（园区无任务）');
}

// 11) 驾驶舱经营盘字段
const dash = await (await fetch(`${BASE}/executive/dashboard`, { headers: H(adminToken) })).json();
ok(typeof dash.business.contractTotal === 'number', `经营盘合同总额字段（${dash.business.contractTotal}）`);
ok(typeof dash.business.paymentReceived === 'number', `经营盘已回款字段（${dash.business.paymentReceived}）`);
ok(typeof dash.business.paymentProgress === 'number' || dash.business.paymentProgress === null, `回款进度字段（${dash.business.paymentProgress}）`);
ok(dash.delivery.totalLaborCost >= 400, `交付盘人力成本字段（${dash.delivery.totalLaborCost}）`);
ok(dash.delivery.projects.every((p) => typeof p.laborCost === 'number'), '项目健康度含 laborCost');

console.log(`\n== 冒烟结果: ${pass} passed, ${fail} failed ==`);
process.exit(fail > 0 ? 1 : 0);
