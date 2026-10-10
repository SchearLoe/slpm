/**
 * R2.0 API 冒烟：任务关注闭环 / 文件+知识库回收站（软删→恢复→彻底删除）/ 工作日历。
 * 运行：node scripts/r2-smoke.mjs（需后端已启动在 8080）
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 注册两个账号：A（工作区 admin）、B（被邀请为 dev）----
const A = await api('POST', '/auth/register', {
  body: { email: `r2a${ts}@test.local`, password: 'r2pass1234', name: 'R2管理员' },
});
const B = await api('POST', '/auth/register', {
  body: { email: `r2b${ts}@test.local`, password: 'r2pass1234', name: 'R2成员' },
});
check('注册 A/B 成功', (A.status === 200 || A.status === 201) && (B.status === 200 || B.status === 201), `${A.status}/${B.status}`);
const tokenA = A.data.token;
const tokenB = B.data.token;
const wsA = A.data.user.workspaces[0].id;
const userB = B.data.user.id;

const inv = await api('POST', `/workspaces/${wsA}/members`, {
  token: tokenA, wsId: wsA, body: { email: `r2b${ts}@test.local`, role: 'dev' },
});
check('B 受邀进入 A 工作区', inv.status === 201 || inv.status === 200, JSON.stringify(inv.data));

// ==================== R2.0.1 任务关注 ====================
console.log('\n--- 任务关注（TaskWatcher） ---');

const t1 = await api('POST', '/tasks', { token: tokenA, wsId: wsA, body: { title: 'R2 关注任务' } });
const tid = t1.data.task.id;
let detail = await api('GET', `/tasks/${tid}`, { token: tokenA, wsId: wsA });
check('创建者自动关注', detail.data.task.watchers?.some((w) => w.user.id === A.data.user.id), JSON.stringify(detail.data.task.watchers));

const watch = await api('POST', `/tasks/${tid}/watch`, { token: tokenB, wsId: wsA });
check('B 关注任务成功', watch.status === 200 && watch.data.watched === true && watch.data.watchers.length === 2, JSON.stringify(watch.data));
const rewatch = await api('POST', `/tasks/${tid}/watch`, { token: tokenB, wsId: wsA });
check('重复关注幂等', rewatch.status === 200 && rewatch.data.watchers.length === 2);

// 列表也带 watchers（前端「我关注的」筛选数据源）
const list = await api('GET', '/tasks', { token: tokenB, wsId: wsA });
check('任务列表返回 watchers', list.data.tasks?.find((t) => t.id === tid)?.watchers?.length === 2);

// B 关注后：A 改状态 → B 收 watch 通知
const notifBefore = await api('GET', '/notifications', { token: tokenB });
const beforeWatchCount = notifBefore.data.notifications.filter((n) => n.type === 'watch').length;
await api('PATCH', `/tasks/${tid}`, { token: tokenA, wsId: wsA, body: { status: '已延期' } });
await sleep(400);
const notifAfter = await api('GET', '/notifications', { token: tokenB });
const afterWatchCount = notifAfter.data.notifications.filter((n) => n.type === 'watch').length;
check('状态变更 → 关注者收 watch 通知', afterWatchCount === beforeWatchCount + 1, `before=${beforeWatchCount} after=${afterWatchCount}`);
const watchNotif = notifAfter.data.notifications.find((n) => n.type === 'watch');
check('通知正文带业务编号', !!watchNotif && /\[T-\d+\]/.test(watchNotif.title), watchNotif?.title);

// 评论也通知关注者
await api('POST', `/tasks/${tid}/comments`, { token: tokenA, wsId: wsA, body: { body: 'R2 评论动态验证' } });
await sleep(400);
const notifComment = await api('GET', '/notifications', { token: tokenB });
check('评论 → 关注者收 watch 通知', notifComment.data.notifications.filter((n) => n.type === 'watch').length === afterWatchCount + 1);

// 被 @ 者不重复收（B 关注中且被 @：只收 mention，watch 通知被去重）
await api('POST', `/tasks/${tid}/comments`, { token: tokenA, wsId: wsA, body: { body: `@R2成员 看一下` } });
await sleep(400);
const notifDedup = await api('GET', '/notifications', { token: tokenB });
const watchAfterDedup = notifDedup.data.notifications.filter((n) => n.type === 'watch').length;
const mentionCount = notifDedup.data.notifications.filter((n) => n.type === 'mention').length;
check('被 @ 时 watch 去重（不新增）', watchAfterDedup === afterWatchCount + 1, `watch=${watchAfterDedup} 期望=${afterWatchCount + 1}`);
check('被 @ 时 mention 正常送达', mentionCount >= 1, `mention=${mentionCount}`);

// 取关后不再收
const unwatch = await api('DELETE', `/tasks/${tid}/watch`, { token: tokenB, wsId: wsA });
check('B 取消关注', unwatch.status === 200 && unwatch.data.watched === false);
const cntBeforeUnwatch = (await api('GET', '/notifications', { token: tokenB })).data.notifications.filter((n) => n.type === 'watch').length;
await api('PATCH', `/tasks/${tid}`, { token: tokenA, wsId: wsA, body: { priority: '低' } });
await sleep(400);
const cntAfterUnwatch = (await api('GET', '/notifications', { token: tokenB })).data.notifications.filter((n) => n.type === 'watch').length;
check('取关后不再收 watch 通知', cntAfterUnwatch === cntBeforeUnwatch, `before=${cntBeforeUnwatch} after=${cntAfterUnwatch}`);

// 改派自动关注新负责人
await api('PATCH', `/tasks/${tid}`, { token: tokenA, wsId: wsA, body: { assigneeId: userB } });
await sleep(300);
detail = await api('GET', `/tasks/${tid}`, { token: tokenA, wsId: wsA });
check('改派后新负责人自动关注', detail.data.task.watchers?.some((w) => w.user.id === userB), JSON.stringify(detail.data.task.watchers?.map((w) => w.user.id)));

// 活动流含关注动作
const act = await api('GET', `/tasks/${tid}/activity`, { token: tokenA, wsId: wsA });
check('活动流含「关注了任务/取消了关注」', act.data.activity?.some((a) => a.action === '关注了任务') && act.data.activity?.some((a) => a.action === '取消了关注'));

// ==================== R2.0.2 文件回收站 ====================
console.log('\n--- 文件回收站 ---');

const form = new FormData();
form.append('file', new Blob([new Uint8Array([37, 80, 68, 70, 45, 49, 50])], { type: 'application/pdf' }), 'r2-test.pdf');
form.append('title', 'R2 回收站测试文档');
const up = await fetch(`${BASE}/files`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${tokenA}`, 'X-Workspace-Id': wsA },
  body: form,
});
const upData = await up.json().catch(() => null);
check('上传文件成功', up.status === 201 && !!upData?.file?.id, JSON.stringify(upData));
const fileId = upData.file.id;

const del = await api('DELETE', `/files/${fileId}`, { token: tokenA, wsId: wsA });
check('删除文件（软删入回收站）', del.status === 200);
const mainList = await api('GET', '/files', { token: tokenA, wsId: wsA });
check('主列表不再含该文件', !mainList.data.files?.some((f) => f.id === fileId));
const trashList = await api('GET', '/files?trash=true', { token: tokenA, wsId: wsA });
check('回收站列表含该文件', trashList.data.files?.some((f) => f.id === fileId && !!f.archivedAt));

const restore = await api('POST', `/files/${fileId}/restore`, { token: tokenA, wsId: wsA });
check('从回收站恢复', restore.status === 200 && !restore.data.file?.archivedAt);
const mainList2 = await api('GET', '/files', { token: tokenA, wsId: wsA });
check('恢复后回到主列表', mainList2.data.files?.some((f) => f.id === fileId));

await api('DELETE', `/files/${fileId}`, { token: tokenA, wsId: wsA });
const purgeByDev = await api('DELETE', `/files/${fileId}/purge`, { token: tokenB, wsId: wsA });
check('普通成员彻底删除被拒 403', purgeByDev.status === 403);
const purge = await api('DELETE', `/files/${fileId}/purge`, { token: tokenA, wsId: wsA });
check('admin 彻底删除成功', purge.status === 200);
const trashList2 = await api('GET', '/files?trash=true', { token: tokenA, wsId: wsA });
check('彻底删除后回收站为空', !trashList2.data.files?.some((f) => f.id === fileId));
const dl = await fetch(`${BASE}/files/${fileId}/download`, { headers: { Authorization: `Bearer ${tokenA}`, 'X-Workspace-Id': wsA } });
check('彻底删除后下载 404', dl.status === 404, `got ${dl.status}`);

// ==================== R2.0.2 知识库回收站 ====================
console.log('\n--- 知识库回收站 ---');

const art = await api('POST', '/articles', { token: tokenB, wsId: wsA, body: { title: 'R2 回收站测试文章', body: '# 正文', category: '技术架构' } });
const artId = art.data.article.id;
const delArt = await api('DELETE', `/articles/${artId}`, { token: tokenA, wsId: wsA });
check('admin 删除他人文章（软删）', delArt.status === 200);
const artTrash = await api('GET', '/articles?trash=true', { token: tokenA, wsId: wsA });
check('文章回收站含该文章', artTrash.data.articles?.some((a) => a.id === artId));
const artDetail = await api('GET', `/articles/${artId}`, { token: tokenA, wsId: wsA });
check('回收站内文章详情 404（不可达）', artDetail.status === 404);
const artRestore = await api('POST', `/articles/${artId}/restore`, { token: tokenB, wsId: wsA });
check('作者恢复文章', artRestore.status === 200 && !artRestore.data.article?.archivedAt);

await api('DELETE', `/articles/${artId}`, { token: tokenB, wsId: wsA });
const artPurgeByDev = await api('DELETE', `/articles/${artId}/purge`, { token: tokenB, wsId: wsA });
check('普通成员彻底删除文章被拒 403', artPurgeByDev.status === 403);
const artPurge = await api('DELETE', `/articles/${artId}/purge`, { token: tokenA, wsId: wsA });
check('admin 彻底删除文章', artPurge.status === 200);

// ==================== R2.0.3 工作日历 ====================
console.log('\n--- 工作日历 ---');

const hByDev = await api('POST', '/holidays', { token: tokenB, wsId: wsA, body: { date: '2026-10-01', name: '国庆' } });
check('普通成员维护节假日被拒 403', hByDev.status === 403);
const hGlobalByWsAdmin = await api('POST', '/holidays', { token: tokenA, wsId: wsA, body: { date: '2026-10-01', name: '国庆', scope: 'global' } });
check('工作区 admin 建全局假期被拒 403', hGlobalByWsAdmin.status === 403);

const h1 = await api('POST', '/holidays', { token: tokenA, wsId: wsA, body: { date: '2026-10-01', name: '国庆节' } });
check('admin 添加工作区假期', h1.status === 201 && h1.data.holiday?.date === '2026-10-01', JSON.stringify(h1.data));
const h2 = await api('POST', '/holidays', { token: tokenA, wsId: wsA, body: { date: '2026-10-01', name: '国庆节（补）' } });
check('同日期重复添加 → 覆盖（同 id）', h2.status === 201 && h2.data.holiday?.id === h1.data.holiday.id && h2.data.holiday?.name === '国庆节（补）');
const hBad = await api('POST', '/holidays', { token: tokenA, wsId: wsA, body: { date: '2026/10/02' } });
check('非法日期格式被拒 400', hBad.status === 400);

const hList = await api('GET', '/holidays', { token: tokenB, wsId: wsA });
check('成员可读节假日列表', hList.status === 200 && hList.data.holidays?.some((h) => h.date === '2026-10-01'));

const hDel = await api('DELETE', `/holidays/${h1.data.holiday.id}`, { token: tokenA, wsId: wsA });
check('admin 删除节假日', hDel.status === 200);
const hList2 = await api('GET', '/holidays', { token: tokenA, wsId: wsA });
check('删除后列表不含该日期', !hList2.data.holidays?.some((h) => h.date === '2026-10-01'));

// ==================== 通知偏好 notifyWatch ====================
console.log('\n--- notifyWatch 偏好 ---');

const put = await api('PUT', '/settings', { token: tokenB, body: { notifyWatch: false } });
check('PUT notifyWatch=false', put.status === 200 && put.data.settings?.notifyWatch === false);
const get = await api('GET', '/settings', { token: tokenB });
check('GET 回读 notifyWatch=false', get.data.settings?.notifyWatch === false);

console.log(`\n========== R2 冒烟结果：${passed} 通过 / ${failed} 失败 ==========`);
process.exit(failed > 0 ? 1 : 0);
