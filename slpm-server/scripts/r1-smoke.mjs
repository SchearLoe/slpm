/**
 * R1 API 冒烟：任务编号 / 工时闭环（登记→锁定→解锁→月度确认） / 批量归档 / 导出。
 * 运行：node scripts/r1-smoke.mjs（需后端已启动在 8080）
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
  return { status: res.status, data, headers: res.headers };
}

// ---- 注册两个账号：A（工作区 admin）、B（被邀请为 dev）----
const A = await api('POST', '/auth/register', {
  body: { email: `r1a${ts}@test.local`, password: 'r1pass1234', name: 'R1管理员' },
});
const B = await api('POST', '/auth/register', {
  body: { email: `r1b${ts}@test.local`, password: 'r1pass1234', name: 'R1成员' },
});
check('注册 A/B 成功', (A.status === 200 || A.status === 201) && (B.status === 200 || B.status === 201), `${A.status}/${B.status}`);
const tokenA = A.data.token;
const tokenB = B.data.token;
const wsA = A.data.user.workspaces[0].id;
const wsB = B.data.user.workspaces[0].id;
const userA = A.data.user.id;
const userB = B.data.user.id;

// ---- R1.2 前置：B 加入 A 的工作区（dev 角色）----
const inv = await api('POST', `/workspaces/${wsA}/members`, {
  token: tokenA, wsId: wsA, body: { email: `r1b${ts}@test.local`, role: 'dev' },
});
check('B 受邀进入 A 工作区', inv.status === 201 || inv.status === 200, JSON.stringify(inv.data));

// ---- R1.3 任务编号 ----
const t1 = await api('POST', '/tasks', { token: tokenA, wsId: wsA, body: { title: 'R1 编号任务一' } });
const t2 = await api('POST', '/tasks', { token: tokenA, wsId: wsA, body: { title: 'R1 编号任务二' } });
check('新任务带业务编号 1/2', t1.data.task?.number === 1 && t2.data.task?.number === 2, JSON.stringify({ n1: t1.data.task?.number, n2: t2.data.task?.number }));
const byNum = await api('GET', '/tasks?number=2', { token: tokenA, wsId: wsA });
check('?number=2 筛选命中', byNum.data.tasks?.length === 1 && byNum.data.tasks[0].id === t2.data.task.id);

// ---- R1.1 工时登记 ----
const tid1 = t1.data.task.id;
const today = new Date();
const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

const log1 = await api('POST', '/timelogs', { token: tokenA, wsId: wsA, body: { taskId: tid1, hours: 2.5, note: '开发' } });
check('登记工时 2.5h（默认今天）', log1.status === 201 && log1.data.log?.hours === 2.5);
const logBad = await api('POST', '/timelogs', { token: tokenA, wsId: wsA, body: { taskId: tid1, hours: 99 } });
check('单条超 24h 被拒', logBad.status === 400);

const taskAfter = await api('GET', `/tasks/${tid1}`, { token: tokenA, wsId: wsA });
check('Task.spentHours 自动汇总', taskAfter.data.task?.spentHours === 2.5, `got ${taskAfter.data.task?.spentHours}`);

// 代登记：普通成员不可代他人登记
const logOnBehalf = await api('POST', '/timelogs', { token: tokenB, wsId: wsA, body: { taskId: tid1, hours: 1, userId: userA } });
check('普通成员代登记被拒 403', logOnBehalf.status === 403);
// B 在独立任务上登记（避开 t1 后续的完成/锁定流程干扰审批流验证）
const tB = await api('POST', '/tasks', { token: tokenA, wsId: wsA, body: { title: 'R1 审批任务' } });
const logB = await api('POST', '/timelogs', { token: tokenB, wsId: wsA, body: { taskId: tB.data.task.id, hours: 3, note: '联调' } });
check('B 登记自己工时 3h', logB.status === 201);

// ---- R1.1 锁定闭环 ----
const complete = await api('PATCH', `/tasks/${tid1}/complete`, { token: tokenA, wsId: wsA });
check('完成任务 → timeLocked 自动置位', complete.data.task?.timeLocked === true);
const logLocked = await api('POST', '/timelogs', { token: tokenA, wsId: wsA, body: { taskId: tid1, hours: 1 } });
check('锁定后登记被拒 400', logLocked.status === 400 && String(logLocked.data?.error || logLocked.data?.message || '').includes('锁定'));
// B（dev）不能解锁
const unlockByDev = await api('PATCH', `/tasks/${tid1}/time-lock`, { token: tokenB, wsId: wsA, body: { locked: false } });
check('dev 解锁被拒 403', unlockByDev.status === 403);
// A 解锁 → 补录 → 重新锁定
const unlock = await api('PATCH', `/tasks/${tid1}/time-lock`, { token: tokenA, wsId: wsA, body: { locked: false } });
check('admin 解锁成功', unlock.status === 200 && unlock.data.task?.timeLocked === false);
const logBackfill = await api('POST', '/timelogs', { token: tokenA, wsId: wsA, body: { taskId: tid1, hours: 1, note: '补录' } });
check('解锁后可补录', logBackfill.status === 201);
const relock = await api('PATCH', `/tasks/${tid1}/time-lock`, { token: tokenA, wsId: wsA, body: { locked: true } });
check('重新锁定', relock.status === 200 && relock.data.task?.timeLocked === true);

// ---- R1.1 月度确认 ----
const month = dateStr.slice(0, 7);
const approveByDev = await api('POST', '/timelogs/approve', { token: tokenB, wsId: wsA, body: { userId: userB, month, action: 'approve' } });
check('dev 审批被拒 403', approveByDev.status === 403);
const approve = await api('POST', '/timelogs/approve', { token: tokenA, wsId: wsA, body: { userId: userB, month, action: 'approve' } });
check('PM/Admin 确认 B 月度工时', approve.status === 200 && approve.data.affected === 1, JSON.stringify(approve.data));
// 已确认不可改
const editApproved = await api('PATCH', `/timelogs/${logB.data.log.id}`, { token: tokenB, wsId: wsA, body: { hours: 5 } });
check('已确认工时修改被拒', editApproved.status === 400);
// 驳回后可改
const reject = await api('POST', '/timelogs/approve', { token: tokenA, wsId: wsA, body: { userId: userB, month, action: 'reject' } });
check('驳回清空确认状态', reject.status === 200);
const editAfterReject = await api('PATCH', `/timelogs/${logB.data.log.id}`, { token: tokenB, wsId: wsA, body: { hours: 3.5 } });
check('驳回后可修改', editAfterReject.status === 200 && editAfterReject.data.log?.hours === 3.5, JSON.stringify(editAfterReject.data));

// ---- R1.1 月度汇总 ----
const summary = await api('GET', `/timelogs/summary?month=${month}&week=${dateStr}`, { token: tokenA, wsId: wsA });
const sumB = summary.data.members?.find((m) => m.userId === userB);
check('汇总：成员排行含 B 且时长正确', summary.status === 200 && sumB?.hours === 3.5, JSON.stringify(sumB));
check('汇总：我的周工时（A=3.5，含已完成任务的补录）', summary.data.mine?.weekHours === 3.5, `got ${summary.data.mine?.weekHours}`);
check('汇总：任务分布含 T-1', summary.data.byTask?.some((t) => t.number === 1));

// ---- R1.2 批量归档 ----
const batch = await api('POST', '/tasks/batch', { token: tokenB, wsId: wsA, body: { ids: [t2.data.task.id], action: 'archive' } });
check('dev 批量移入回收站（可逆，不限权）', batch.status === 200 && batch.data.affected === 1);
const recycle = await api('GET', '/tasks?archived=only', { token: tokenA, wsId: wsA });
check('回收站可见', recycle.data.tasks?.some((t) => t.id === t2.data.task.id));

// ---- 导出 xlsx ----
const exp = await fetch(`${BASE}/timelogs/export?month=${month}`, {
  headers: { Authorization: `Bearer ${tokenA}`, 'X-Workspace-Id': wsA },
});
const buf = Buffer.from(await exp.arrayBuffer());
check('导出 xlsx（PK 头 + 非空）', exp.status === 200 && buf.length > 1000 && buf[0] === 0x50 && buf[1] === 0x4b, `size=${buf.length}`);

// ---- 编号展示到通知（改派触发；通知写库为 fire-and-forget，稍等落库）----
const t3 = await api('POST', '/tasks', { token: tokenA, wsId: wsA, body: { title: 'R1 改派任务' } });
await api('PATCH', `/tasks/${t3.data.task.id}`, { token: tokenA, wsId: wsA, body: { assigneeId: userB } });
await new Promise((r) => setTimeout(r, 800));
const notifB = await api('GET', '/notifications', { token: tokenB, wsId: wsB });
const assignNotif = notifB.data.notifications?.find((n) => n.type === 'assign');
check('指派通知正文带 [T-x] 编号', !!assignNotif?.body?.match(/\[T-\d+\]/), assignNotif?.body);

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
