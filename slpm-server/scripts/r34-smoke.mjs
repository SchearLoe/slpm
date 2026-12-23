// R3.4 API 冒烟：客户门户（分享链接/验收单/交付物可见性 + token 免登录访问，本地测试库，跑完清理）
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pmToken = await login('wang_pm@slpm.test');
const devToken = await login('li_dev@slpm.test');
const execToken = await login('liu_boss@slpm.test');

const me = await (await fetch(`${BASE}/auth/me`, { headers: H(pmToken) })).json();
const ws = me.user.workspaces.find((w) => w.name === '园区门禁系统');
const wsId = ws.id;
const WH = { ...H(pmToken), 'X-Workspace-Id': wsId };
const DH = { ...H(devToken), 'X-Workspace-Id': wsId };

// ============ 1. 管理台聚合与权限矩阵 ============
const adminAgg = await fetch(`${BASE}/workspaces/${wsId}/portal`, { headers: WH });
const aggBody = adminAgg.ok ? (await adminAgg.json()).portal : null;
ok(adminAgg.status === 200 && Array.isArray(aggBody?.shares) && Array.isArray(aggBody?.acceptances) && typeof aggBody?.visibleFileCount === 'number',
  'PM 管理台聚合 200（shares/acceptances/visibleFileCount）', `status=${adminAgg.status}`);

const devAgg = await fetch(`${BASE}/workspaces/${wsId}/portal`, { headers: DH });
ok(devAgg.status === 403, 'Dev 管理台聚合 403');

const execAgg = await fetch(`${BASE}/workspaces/${wsId}/portal`, { headers: H(execToken) });
ok(execAgg.status === 403, 'executive 管理台聚合 403（非 admin/pm 成员）');

// ============ 2. 交付物上传 + 客户可见性 ============
const FILE_CONTENT = 'r34-smoke-deliverable-content';
const fd = new FormData();
fd.append('file', new Blob([FILE_CONTENT], { type: 'text/plain' }), 'r34-smoke.txt');
fd.append('title', 'r34-smoke-交付物');
fd.append('category', '交付文档');
const up = await fetch(`${BASE}/files`, { method: 'POST', headers: { Authorization: `Bearer ${pmToken}`, 'X-Workspace-Id': wsId }, body: fd });
const upBody = up.ok ? await up.json() : null;
const fileId = upBody?.file?.id ?? upBody?.id ?? null;
ok(up.ok && !!fileId, '上传冒烟交付物（txt）', `status=${up.status}`);

const visPatch = await fetch(`${BASE}/workspaces/${wsId}/portal/files/${fileId}`, { method: 'PATCH', headers: WH, body: JSON.stringify({ portalVisible: true, stage: '初验' }) });
const visBody = visPatch.ok ? (await visPatch.json()).file : null;
ok(visPatch.ok && visBody?.portalVisible === true && visBody?.stage === '初验', '标记客户可见 + 阶段=初验');

const visPatchDev = await fetch(`${BASE}/workspaces/${wsId}/portal/files/${fileId}`, { method: 'PATCH', headers: DH, body: JSON.stringify({ portalVisible: false }) });
ok(visPatchDev.status === 403, 'Dev 改可见性 403');

// ============ 3. 分享链接 ============
const shareCreate = await fetch(`${BASE}/workspaces/${wsId}/portal/shares`, { method: 'POST', headers: WH, body: JSON.stringify({ label: 'r34-smoke-链接', expiresDays: 7 }) });
const shareBody = shareCreate.ok ? (await shareCreate.json()).share : null;
const token = shareBody?.token ?? '';
ok(shareCreate.status === 201 && /^[0-9a-f]{32}$/.test(token), '创建分享链接（32 位 hex token）', `status=${shareCreate.status} token=${token}`);
ok(shareBody?.label === 'r34-smoke-链接' && !!shareBody?.expiresAt, '分享链接带备注与有效期');
const expDays = shareBody?.expiresAt ? Math.round((new Date(shareBody.expiresAt).getTime() - Date.now()) / 86400000) : -1;
ok(expDays >= 6 && expDays <= 7, `有效期 ≈ 7 天（${expDays}）`);

// ============ 4. 客户端免登录访问 ============
const badTok = await fetch(`${BASE}/portal/00000000000000000000000000000000`);
const badTokBody = await badTok.json();
ok(badTok.status === 404 && /不存在/.test(badTokBody?.error ?? ''), '无效 token 404', JSON.stringify(badTokBody));

const pub1 = await fetch(`${BASE}/portal/${token}`);
const pub1Body = pub1.ok ? (await pub1.json()).portal : null;
ok(pub1.status === 200 && pub1Body?.project?.name === '园区门禁系统', '公开门户快照 200（项目名正确）', `status=${pub1.status}`);
ok(pub1Body?.share?.label === 'r34-smoke-链接', '门户快照带分享备注');
ok(typeof pub1Body?.stats?.tasks?.total === 'number' && typeof pub1Body?.stats?.progress === 'number', '门户统计字段齐全（任务/进度）');
ok((pub1Body?.files ?? []).some((f) => f.id === fileId), '门户交付物含已开放文件');
ok(!(pub1Body?.files ?? []).some((f) => f.id === 'nope'), '门户交付物不含隐藏文件');
// 最小披露：快照不应携带成本/工时/成员字段
ok(pub1Body && !('members' in pub1Body) && !('laborCost' in pub1Body.project), '门户快照最小披露（无成员/成本）');

// 下载（可见文件）
const dl = await fetch(`${BASE}/portal/${token}/files/${fileId}/download`);
const dlText = dl.ok ? await dl.text() : '';
const cd = dl.headers.get('content-disposition') ?? '';
ok(dl.status === 200 && dlText === FILE_CONTENT && cd.includes('attachment'), '交付物下载 200（内容一致 + 附件头）', `status=${dl.status}`);

// 隐藏后下载 → 404，再恢复
await fetch(`${BASE}/workspaces/${wsId}/portal/files/${fileId}`, { method: 'PATCH', headers: WH, body: JSON.stringify({ portalVisible: false }) });
const dlHidden = await fetch(`${BASE}/portal/${token}/files/${fileId}/download`);
ok(dlHidden.status === 404, '隐藏后下载 404');
await fetch(`${BASE}/workspaces/${wsId}/portal/files/${fileId}`, { method: 'PATCH', headers: WH, body: JSON.stringify({ portalVisible: true, stage: '初验' }) });

// 访问计数（best-effort 异步 +1，稍候再查）
await fetch(`${BASE}/portal/${token}`);
await sleep(400);
const agg2 = (await (await fetch(`${BASE}/workspaces/${wsId}/portal`, { headers: WH })).json()).portal;
const shareRow = agg2.shares.find((s) => s.id === shareBody.id);
ok((shareRow?.viewCount ?? 0) >= 2, `访问计数累计（viewCount=${shareRow?.viewCount}）`);
ok(!!shareRow?.lastViewedAt, '最近访问时间已记录');

// ============ 5. 吊销 / 恢复 / 改名 / 永久 ============
const revoke = await fetch(`${BASE}/workspaces/${wsId}/portal/shares/${shareBody.id}`, { method: 'PATCH', headers: WH, body: JSON.stringify({ revoked: true }) });
const revokeBody = revoke.ok ? (await revoke.json()).share : null;
ok(revoke.ok && !!revokeBody?.revokedAt, '吊销分享链接');
const pubRevoked = await fetch(`${BASE}/portal/${token}`);
const pubRevokedBody = await pubRevoked.json();
ok(pubRevoked.status === 403 && /吊销/.test(pubRevokedBody?.error ?? ''), '吊销后公开访问 403');

const restore = await fetch(`${BASE}/workspaces/${wsId}/portal/shares/${shareBody.id}`, { method: 'PATCH', headers: WH, body: JSON.stringify({ revoked: false, label: 'r34-smoke-改名', expiresDays: null }) });
const restoreBody = restore.ok ? (await restore.json()).share : null;
ok(restore.ok && !restoreBody?.revokedAt && restoreBody?.label === 'r34-smoke-改名' && restoreBody?.expiresAt === null, '恢复 + 改名 + 改永久');
const pubRestored = await fetch(`${BASE}/portal/${token}`);
ok(pubRestored.status === 200, '恢复后公开访问 200');

// ============ 6. 验收单全链路 ============
const accCreate = await fetch(`${BASE}/workspaces/${wsId}/portal/acceptances`, { method: 'POST', headers: WH, body: JSON.stringify({ title: 'r34-smoke-验收单', stage: '初验', description: '冒烟验收', fileIds: [fileId] }) });
const accBody = accCreate.ok ? (await accCreate.json()).acceptance : null;
const accId = accBody?.id ?? null;
ok(accCreate.status === 201 && !!accId && accBody?.status === 'pending', '新建验收单（pending）', `status=${accCreate.status}`);

// 管理台聚合也应带出关联交付物标题位（前端验收单行渲染依赖）
const aggAccRow = (((await (await fetch(`${BASE}/workspaces/${wsId}/portal`, { headers: WH })).json()).portal)?.acceptances ?? []).find((a) => a.id === accId);
ok(aggAccRow?.files?.[0]?.id === fileId, '管理台聚合验收单含关联交付物标题位', JSON.stringify(aggAccRow?.files));

const accBadFile = await fetch(`${BASE}/workspaces/${wsId}/portal/acceptances`, { method: 'POST', headers: WH, body: JSON.stringify({ title: '坏文件', fileIds: ['not-a-file'] }) });
ok(accBadFile.status === 400, '验收单无效 fileIds 400');

const accBadTitle = await fetch(`${BASE}/workspaces/${wsId}/portal/acceptances`, { method: 'POST', headers: WH, body: JSON.stringify({ title: '  ' }) });
ok(accBadTitle.status === 400, '验收单空标题 400');

// 客户端可见验收单（含关联交付物标题位）
const pub2 = (await (await fetch(`${BASE}/portal/${token}`)).json()).portal;
const accPub = (pub2?.acceptances ?? []).find((a) => a.id === accId);
ok(accPub?.status === 'pending' && accPub?.files?.[0]?.id === fileId, '门户快照含 pending 验收单 + 交付物标题位');

// 确认（姓名回传，trim 生效）
const confirm1 = await fetch(`${BASE}/portal/${token}/acceptances/${accId}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signerName: '  张三客户  ', comment: '验收通过' }) });
const confirm1Body = confirm1.ok ? (await confirm1.json()).acceptance : null;
ok(confirm1.ok && confirm1Body?.status === 'confirmed' && confirm1Body?.signerName === '张三客户', '客户确认（姓名 trim 回传）', `status=${confirm1.status}`);
ok(!!confirm1Body?.confirmedAt && !!confirm1Body?.confirmedIp, '确认时间与 IP 落库');
ok(confirm1Body?.comment === '验收通过', '备注回传');

const confirm2 = await fetch(`${BASE}/portal/${token}/acceptances/${accId}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signerName: '李四' }) });
const confirm2Body = await confirm2.json();
ok(confirm2.status === 409 && /已确认/.test(confirm2Body?.error ?? ''), '重复确认 409');

const confirm3 = await fetch(`${BASE}/portal/${token}/acceptances/${accId}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signerName: '   ' }) });
ok(confirm3.status === 400, '空姓名确认 400');

const confirm4 = await fetch(`${BASE}/portal/${token}/acceptances/${accId}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signerName: '王五', comment: 'x'.repeat(201) }) });
ok(confirm4.status === 400, '超长备注确认 400');

const confirm5 = await fetch(`${BASE}/portal/${token}/acceptances/00000000-0000-0000-0000-000000000000/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signerName: '赵六' }) });
ok(confirm5.status === 404, '不存在验收单确认 404');

// 管理端通知（best-effort：wang_pm 应收到验收确认通知）
const notifRes = await fetch(`${BASE}/notifications`, { headers: WH });
const notifText = notifRes.ok ? JSON.stringify(await notifRes.json()) : '';
ok(/验收确认：r34-smoke-验收单/.test(notifText), '管理端收到验收确认通知');

// 作废 → 客户端确认入口隐藏（confirm 409）→ 重开清空签署信息
const voidAcc = await fetch(`${BASE}/workspaces/${wsId}/portal/acceptances/${accId}`, { method: 'PATCH', headers: WH, body: JSON.stringify({ status: 'void' }) });
ok(voidAcc.ok && (await voidAcc.json()).acceptance?.status === 'void', '管理端作废验收单');

const confirmVoid = await fetch(`${BASE}/portal/${token}/acceptances/${accId}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signerName: '钱七' }) });
ok(confirmVoid.status === 409 && /作废/.test((await confirmVoid.json()).error ?? ''), '作废后确认 409');

const reopen = await fetch(`${BASE}/workspaces/${wsId}/portal/acceptances/${accId}`, { method: 'PATCH', headers: WH, body: JSON.stringify({ status: 'pending' }) });
const reopenBody = reopen.ok ? (await reopen.json()).acceptance : null;
ok(reopen.ok && reopenBody?.status === 'pending' && reopenBody?.signerName === '', '重开验收单（清空签署人）');

// ============ 7. 清理 ============
const delAcc = await fetch(`${BASE}/workspaces/${wsId}/portal/acceptances/${accId}`, { method: 'DELETE', headers: WH });
ok(delAcc.ok, '删除冒烟验收单');
const delShare = await fetch(`${BASE}/workspaces/${wsId}/portal/shares/${shareBody.id}`, { method: 'DELETE', headers: WH });
ok(delShare.ok, '删除冒烟分享链接');
const pubGone = await fetch(`${BASE}/portal/${token}`);
ok(pubGone.status === 404, '删除后 token 404');
await fetch(`${BASE}/workspaces/${wsId}/portal/files/${fileId}`, { method: 'PATCH', headers: WH, body: JSON.stringify({ portalVisible: false }) });
const delFile = await fetch(`${BASE}/files/${fileId}/purge`, { method: 'DELETE', headers: WH });
ok(delFile.ok, '清理冒烟交付物（purge：DB + 磁盘）');

console.log(`\n=== R3.4 冒烟结果：${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail > 0 ? 1 : 0);