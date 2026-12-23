// R3.4 GUI 测试环境准备（阶段二）：预清理 r34-gui-* 残留 → 上传交付物并开放
// 用法：node r34-gui-prep.mjs [cleanup]（cleanup 只做预清理，供测试后收尾复用）
const BASE = 'http://localhost:8080/api';
const MODE = process.argv[2] ?? 'setup';

const login = async (email) => {
  const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Test1234' }) });
  return (await r.json()).token;
};
const pmToken = await login('wang_pm@slpm.test');
const H = { Authorization: `Bearer ${pmToken}`, 'Content-Type': 'application/json' };
const me = await (await fetch(`${BASE}/auth/me`, { headers: H })).json();
const wsId = me.user.workspaces.find((w) => w.name === '园区门禁系统').id;
const WH = { ...H, 'X-Workspace-Id': wsId };

// 预清理 r34-gui-*（验收单 / 分享链接 / 交付物）
const agg = (await (await fetch(`${BASE}/workspaces/${wsId}/portal`, { headers: WH })).json()).portal;
for (const a of agg.acceptances ?? []) if (String(a.title).includes('r34-gui')) await request2('DELETE', `/workspaces/${wsId}/portal/acceptances/${a.id}`);
for (const s of agg.shares ?? []) if (String(s.label).includes('r34-gui')) await request2('DELETE', `/workspaces/${wsId}/portal/shares/${s.id}`);
const fl = (await (await fetch(`${BASE}/files`, { headers: WH })).json()).files;
for (const f of fl ?? []) if (String(f.title).includes('r34-gui')) await request2('DELETE', `/files/${f.id}/purge`);

async function request2(method, path) {
  const r = await fetch(`${BASE}${path}`, { method, headers: WH });
  console.log(method, path, '→', r.status);
  return r;
}

if (MODE === 'cleanup') {
  console.log('cleanup done, wsId=' + wsId);
  process.exit(0);
}

// 上传交付物并标记客户可见（阶段=初验）
const fd = new FormData();
fd.append('file', new Blob([Buffer.from('r34-gui-deliverable-content')], { type: 'text/plain' }), 'r34-gui.txt');
fd.append('title', 'r34-gui-交付物');
fd.append('category', '交付文档');
const up = await fetch(`${BASE}/files`, { method: 'POST', headers: { Authorization: `Bearer ${pmToken}`, 'X-Workspace-Id': wsId }, body: fd });
const fileId = (await up.json()).file.id;
const patch = await fetch(`${BASE}/workspaces/${wsId}/portal/files/${fileId}`, { method: 'PATCH', headers: WH, body: JSON.stringify({ portalVisible: true, stage: '初验' }) });
console.log('upload →', up.status, 'fileId=' + fileId, 'patch →', patch.status);
console.log('PREP-OK wsId=' + wsId + ' fileId=' + fileId);