// R3.3 API 冒烟：报表中心（周报/月报/三维工时透视/xlsx·pdf 导出/权限矩阵，本地测试库，跑完清理）
// 前置：后端 8080 已启动；测试世界含园区门禁系统（wang_pm=admin、li_dev=dev、liu_boss=executive）
const BASE = 'http://localhost:8080/api';
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('ok', name); }
  else { fail++; console.log('FAIL', name, extra); }
};

const login = async (email, password = ['Test', '1234'].join('')) => {
  const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return (await r.json()).token;
};

const H = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });

const execToken = await login('liu_boss@slpm.test');
const pmToken = await login('wang_pm@slpm.test');
const devToken = await login('li_dev@slpm.test');

// 找园区门禁系统
const me = await (await fetch(`${BASE}/auth/me`, { headers: H(pmToken) })).json();
const ws = me.user.workspaces.find((w) => w.name === '园区门禁系统');
const wsId = ws.id;
const WH = { ...H(pmToken), 'X-Workspace-Id': wsId };
const DH = { ...H(devToken), 'X-Workspace-Id': wsId };

const pad2 = (n) => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const monthStr = () => todayStr().slice(0, 7);

// ============ 1. 权限矩阵 ============
const execWeekly = await fetch(`${BASE}/reports/weekly`, { headers: H(execToken) });
const execWeeklyBody = execWeekly.ok ? (await execWeekly.json()).report : null;
ok(execWeekly.status === 200, 'executive 全局周报 200');
ok(execWeeklyBody?.kind === 'week', '周报 kind=week');
ok(/^\d{4}-\d{2}-\d{2} ~ \d{4}-\d{2}-\d{2}$/.test(execWeeklyBody?.period?.label ?? ''), `周报周期标签（${execWeeklyBody?.period?.label}）`);
ok(typeof execWeeklyBody?.summary?.tasksCreated === 'number' && typeof execWeeklyBody?.summary?.totalHours === 'number', '周报汇总字段齐全');
ok((execWeeklyBody?.projects?.length ?? 0) >= 1, `周报含项目（${execWeeklyBody?.projects?.length} 个）`);
ok(!!execWeeklyBody?.generatedAt, '周报带统计时点');

const execMonthly = await fetch(`${BASE}/reports/monthly?month=${monthStr()}`, { headers: H(execToken) });
const execMonthlyBody = execMonthly.ok ? (await execMonthly.json()).report : null;
ok(execMonthly.status === 200 && execMonthlyBody?.kind === 'month', 'executive 全局月报 200');
ok(execMonthlyBody?.period?.label === monthStr(), `月报周期标签=${monthStr()}`);
ok(typeof execMonthlyBody?.summary?.laborCost === 'number' && typeof execMonthlyBody?.summary?.unCostedHours === 'number', '月报成本字段齐全');

const execMatrix = await fetch(`${BASE}/reports/hours-matrix`, { headers: H(execToken) });
const execMatrixBody = execMatrix.ok ? await execMatrix.json() : null;
ok(execMatrix.status === 200 && Array.isArray(execMatrixBody?.columns) && Array.isArray(execMatrixBody?.rows), 'executive 全局工时透视 200');

const pmGlobal = await fetch(`${BASE}/reports/weekly`, { headers: H(pmToken) });
ok(pmGlobal.status === 403, 'PM 全局周报 403');

const pmScoped = await fetch(`${BASE}/reports/weekly?workspaceId=${wsId}`, { headers: H(pmToken) });
const pmScopedBody = pmScoped.ok ? (await pmScoped.json()).report : null;
ok(pmScoped.status === 200 && pmScopedBody?.scope?.name === '园区门禁系统', 'PM 项目周报 200（scope 正确）');

const devScoped = await fetch(`${BASE}/reports/weekly?workspaceId=${wsId}`, { headers: DH });
ok(devScoped.status === 403, 'Dev 项目周报 403');

const devGlobalExport = await fetch(`${BASE}/reports/export?type=weekly&format=xlsx`, { headers: H(devToken) });
ok(devGlobalExport.status === 403, 'Dev 导出 403');

const execScoped = await fetch(`${BASE}/reports/weekly?workspaceId=${wsId}`, { headers: H(execToken) });
ok(execScoped.status === 200, 'executive 项目周报 200（高管可查任意项目）');

// ============ 2. 参数校验 ============
const bad = async (url, headers) => (await fetch(`${BASE}${url}`, { headers })).status;
ok(await bad('/reports/weekly?date=2026-13-99', H(execToken)) === 400, '周报非法日期 400');
ok(await bad('/reports/weekly?month=2026-12', H(execToken)) === 400, '周报不接受 month 400');
ok(await bad('/reports/monthly?month=2026-1', H(execToken)) === 400, '月报非法月份 400');
ok(await bad('/reports/monthly?date=2026-12-01', H(execToken)) === 400, '月报不接受 date 400');
ok(await bad(`/reports/hours-matrix?from=${todayStr()}&to=2020-01-01`, H(execToken)) === 400, '透视 from>to 400');
ok(await bad('/reports/export?type=annual&format=xlsx', H(execToken)) === 400, '导出非法 type 400');
ok(await bad('/reports/export?type=weekly&format=docx', H(execToken)) === 400, '导出非法 format 400');

// ============ 3. 工时联动精确断言（登记 1.5h → 周报/透视 +1.5 → 删除回落） ============
const tasksRes = await (await fetch(`${BASE}/tasks`, { headers: DH })).json();
const openTasks = tasksRes.tasks.filter((t) => t.status !== '已完成');
let targetTask = null;
for (const t of openTasks) {
  const r = await fetch(`${BASE}/timelogs`, { method: 'POST', headers: DH, body: JSON.stringify({ taskId: t.id, hours: 0.25, note: 'r33-smoke-probe' }) });
  if (r.status === 201 || r.ok) {
    const j = await r.json();
    if (j.log?.id) {
      await fetch(`${BASE}/timelogs/${j.log.id}`, { method: 'DELETE', headers: DH });
      targetTask = t;
      break;
    }
  }
}
ok(!!targetTask, `找到可登记工时的开放任务${targetTask ? `（T-${targetTask.number ?? '?'}）` : ''}`);

if (targetTask) {
  const weeklyOf = async () => (await (await fetch(`${BASE}/reports/weekly?workspaceId=${wsId}`, { headers: WH })).json()).report;
  const devMatrixTotal = async () => {
    const m = await (await fetch(`${BASE}/reports/hours-matrix?from=${todayStr()}&to=${todayStr()}&workspaceId=${wsId}`, { headers: WH })).json();
    let total = 0;
    for (const row of m.rows) for (const mm of row.members) total += mm.total;
    return total;
  };

  const t0 = (await weeklyOf()).summary.totalHours;
  const m0 = await devMatrixTotal();

  const created = await fetch(`${BASE}/timelogs`, { method: 'POST', headers: DH, body: JSON.stringify({ taskId: targetTask.id, hours: 1.5, note: 'r33-smoke' }) });
  const createdBody = created.ok ? await created.json() : null;
  ok(created.ok && !!createdBody?.log?.id, '登记 1.5h 工时');

  const t1 = (await weeklyOf()).summary.totalHours;
  ok(Math.abs(t1 - t0 - 1.5) < 1e-6, `周报工时 +1.5（${t0} → ${t1}）`);
  const m1 = await devMatrixTotal();
  ok(Math.abs(m1 - m0 - 1.5) < 1e-6, `透视合计 +1.5（${m0} → ${m1}）`);

  const monthlyScoped = await (await fetch(`${BASE}/reports/monthly?workspaceId=${wsId}`, { headers: WH })).json();
  ok(typeof monthlyScoped.report?.summary?.laborCost === 'number', '月报项目成本字段（工时×主属部门单价）');

  const del = await fetch(`${BASE}/timelogs/${createdBody.log.id}`, { method: 'DELETE', headers: DH });
  ok(del.ok, '清理冒烟工时记录');
  const t2 = (await weeklyOf()).summary.totalHours;
  ok(Math.abs(t2 - t0) < 1e-6, `删除后周报工时回落（${t2} = ${t0}）`);
}

// ============ 4. 导出（xlsx / pdf） ============
async function exportCheck(type, format, expectMagic, name) {
  const r = await fetch(`${BASE}/reports/export?type=${type}&format=${format}`, { headers: H(execToken) });
  if (!r.ok) { ok(false, name, `status=${r.status}`); return; }
  const buf = Buffer.from(await r.arrayBuffer());
  const magic = buf.subarray(0, 5).toString('latin1');
  const ct = r.headers.get('content-type') ?? '';
  const cd = r.headers.get('content-disposition') ?? '';
  ok(
    magic.startsWith(expectMagic) && buf.length > 500 && cd.includes('attachment'),
    name,
    `magic=${magic} len=${buf.length} ct=${ct}`,
  );
}
await exportCheck('weekly', 'xlsx', 'PK', '周报导出 xlsx（zip 魔数 + 附件头）');
await exportCheck('weekly', 'pdf', '%PDF-', '周报导出 pdf');
await exportCheck('monthly', 'xlsx', 'PK', '月报导出 xlsx');
await exportCheck('monthly', 'pdf', '%PDF-', '月报导出 pdf');
await exportCheck('hours', 'xlsx', 'PK', '工时透视导出 xlsx');
await exportCheck('hours', 'pdf', '%PDF-', '工时透视导出 pdf');

const pmExportScoped = await fetch(`${BASE}/reports/export?type=weekly&format=xlsx&workspaceId=${wsId}`, { headers: H(pmToken) });
ok(pmExportScoped.status === 200, 'PM 项目周报导出 200');

console.log(`\n=== R3.3 冒烟结果：${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail > 0 ? 1 : 0);
