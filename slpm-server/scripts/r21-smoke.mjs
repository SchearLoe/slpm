/**
 * R2.1 API 冒烟：组织架构（部门 CRUD 权限/环保护/软删）+ 部门主管工时可见性 + 成员接口部门归属。
 * 运行：npx tsx scripts/r21-smoke.mjs（需后端已启动在 8080；用 tsx 以加载 .env 直连 DB 提升 system_admin）
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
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

// ---- 注册账号（register 即发 token，不再单独 login，省认证限流配额）----
const reg = async (email, name) =>
  (await api('POST', '/auth/register', { body: { email, password: 'r21pass1234', name } })).data;

const admin = await reg(`r21admin${ts}@test.local`, 'R21系统管理员');
const w = await reg(`r21w${ts}@test.local`, 'R21项目主');
const b = await reg(`r21b${ts}@test.local`, 'R21部门主管');
const c = await reg(`r21c${ts}@test.local`, 'R21成员丙');
const d = await reg(`r21d${ts}@test.local`, 'R21成员丁');
check('注册 5 个账号', !!(admin?.token && w?.token && b?.token && c?.token && d?.token));

// 直连 DB 把 admin 提为 system_admin（模拟首个用户身份，避免依赖既有库状态）
await prisma.user.update({ where: { id: admin.user.id }, data: { role: 'system_admin' } });
check('admin 提升为 system_admin', true);

const wsW = w.user.workspaces[0].id;
// W 邀请 B/C/D 进自己工作区（都为 dev —— 非管理角色，工时可见性才有区分度）
for (const u of [b, c, d]) {
  const inv = await api('POST', `/workspaces/${wsW}/members`, {
    token: w.token, wsId: wsW, body: { email: u.user.email, role: 'dev' },
  });
  if (!(inv.status === 200 || inv.status === 201)) { check('邀请成员', false, JSON.stringify(inv.data)); }
}
check('B/C/D 进入 W 工作区（dev）', true);

// ==================== 部门 CRUD ====================
console.log('\n--- 部门 CRUD 与权限 ---');

const deny = await api('POST', '/departments', { token: w.token, body: { name: '越权部门' } });
check('非 system_admin 建部门被拒 403', deny.status === 403);

const usersDeny = await api('GET', '/users', { token: w.token });
check('非 system_admin 读用户目录被拒 403', usersDeny.status === 403);
const users = await api('GET', '/users', { token: admin.token });
check('system_admin 读用户目录', users.status === 200 && users.data.users.length >= 5);

const eng = await api('POST', '/departments', {
  token: admin.token,
  body: { name: '工程部', leaderId: b.user.id, memberIds: [c.user.id] },
});
check('创建工程部（主管 B，成员 C）', eng.status === 201 && eng.data.department?.memberCount === 1, JSON.stringify(eng.data));

const fe = await api('POST', '/departments', {
  token: admin.token,
  body: { name: '前端组', parentId: eng.data.department.id, memberIds: [c.user.id, d.user.id] },
});
check('创建子部门前端组（挂在工程部下）', fe.status === 201 && fe.data.department?.parentId === eng.data.department.id, JSON.stringify(fe.data));

const badParent = await api('POST', '/departments', { token: admin.token, body: { name: '坏部门', parentId: 'nonexistent1234567890abcd' } });
check('非法 parentId 被拒 400', badParent.status === 400);

const cycle = await api('PATCH', `/departments/${eng.data.department.id}`, {
  token: admin.token, body: { parentId: fe.data.department.id },
});
check('把工程部挂到子部门下被拒 400（防环）', cycle.status === 400, JSON.stringify(cycle.data));

const selfParent = await api('PATCH', `/departments/${eng.data.department.id}`, {
  token: admin.token, body: { parentId: eng.data.department.id },
});
check('上级设为自己被拒 400', selfParent.status === 400);

// ==================== 成员接口部门归属 ====================
console.log('\n--- 成员接口部门归属 ---');

const members = await api('GET', `/workspaces/${wsW}/members`, { token: w.token, wsId: wsW });
const cMember = members.data.members?.find((m) => m.userId === c.user.id);
const dMember = members.data.members?.find((m) => m.userId === d.user.id);
check('成员接口返回 C 的部门（主属工程部）', cMember?.departments?.[0]?.name === '工程部', JSON.stringify(cMember?.departments));
check('成员接口返回 D 的部门（前端组）', dMember?.departments?.[0]?.name === '前端组', JSON.stringify(dMember?.departments));

// ==================== 部门主管工时可见性 ====================
console.log('\n--- 部门主管工时可见性 ---');

const task = await api('POST', '/tasks', { token: w.token, wsId: wsW, body: { title: 'R21 工时可见性任务' } });
const cLog = await api('POST', '/timelogs', { token: c.token, wsId: wsW, body: { taskId: task.data.task.id, hours: 3 } });
check('C 登记工时 3h', cLog.status === 201);

const leaderView = await api('GET', `/timelogs?userId=${c.user.id}`, { token: b.token, wsId: wsW });
check('部门主管 B 可看成员 C 的工时明细', leaderView.status === 200 && leaderView.data.logs?.length === 1, `${leaderView.status}`);

const outsiderView = await api('GET', `/timelogs?userId=${c.user.id}`, { token: d.token, wsId: wsW });
check('非主管同角色 D 看 C 工时被拒 403', outsiderView.status === 403, `${outsiderView.status}`);

const selfView = await api('GET', `/timelogs?userId=${c.user.id}`, { token: c.token, wsId: wsW });
check('成员看自己工时始终允许', selfView.status === 200);

// C 被移出工程部后主管立即不可见
await api('PATCH', `/departments/${eng.data.department.id}`, {
  token: admin.token, body: { memberIds: [] },
});
const leaderView2 = await api('GET', `/timelogs?userId=${c.user.id}`, { token: b.token, wsId: wsW });
check('C 移出部门后主管不可再看其工时', leaderView2.status === 403, `${leaderView2.status}`);

// ==================== 软删除与悬挂父级 ====================
console.log('\n--- 软删除 ---');

const archive = await api('DELETE', `/departments/${fe.data.department.id}`, { token: admin.token });
check('归档前端组', archive.status === 200);
const list1 = await api('GET', '/departments', { token: admin.token });
check('归档后列表不含前端组', !list1.data.departments?.some((x) => x.id === fe.data.department.id));
const purge403 = await api('DELETE', `/departments/${eng.data.department.id}`, { token: w.token });
check('非 system_admin 归档被拒 403', purge403.status === 403);

// 归档父部门后，子部门视作根（parentId 悬挂由前端/接口归根处理）
const parent1 = await api('DELETE', `/departments/${eng.data.department.id}`, { token: admin.token });
check('归档工程部', parent1.status === 200);
const list2 = await api('GET', '/departments', { token: admin.token });
check('全部部门已归档 → 列表为空', (list2.data.departments ?? []).length === 0, JSON.stringify(list2.data.departments));

console.log(`\n========== R2.1 冒烟结果：${passed} 通过 / ${failed} 失败 ==========`);
await prisma.$disconnect();
process.exit(failed > 0 ? 1 : 0);
