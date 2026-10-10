import fs from 'node:fs';
import path from 'node:path';
import type { APIRequestContext } from '@playwright/test';

/**
 * R2.1：E2E 认证缓存 —— 认证接口（register/login）有每分钟 10 次限流，
 * 而全套件 5 个 spec 文件各自注册/登录会撞上窗口。这里把 token 持久化到磁盘
 * 跨文件复用（/auth/me 不限流，用前先校验有效性），整个运行期每个账号最多登录一次。
 */

const CACHE_FILE = path.join(process.cwd(), 'e2e', '.auth-cache.json');
const BASE = 'http://localhost:8080/api';

const memory = new Map<string, string>();

function readCache(): Record<string, string> {
  try {
    return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) as Record<string, string>;
  } catch {
    return {};
  }
}

function writeCache(cache: Record<string, string>): void {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));
  } catch {
    /* 缓存写失败不影响测试，退化为按文件登录 */
  }
}

/** 取缓存 token（内存优先，其次磁盘） */
export function cachedToken(email: string): string | undefined {
  return memory.get(email) ?? readCache()[email];
}

/** 写入缓存（UI 注册拿到 token 后调用） */
export function cacheToken(email: string, token: string): void {
  memory.set(email, token);
  const cache = readCache();
  cache[email] = token;
  writeCache(cache);
}

/** 登录：缓存命中且 /auth/me 校验通过则复用，否则真实登录（每账号每运行至多一次） */
export async function cachedLogin(request: APIRequestContext, email: string, password: string): Promise<string> {
  const seen = new Set<string>();
  for (const token of [memory.get(email), readCache()[email]]) {
    if (!token || seen.has(token)) continue;
    seen.add(token);
    const me = await request
      .get(`${BASE}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
      .catch(() => null);
    if (me?.ok()) {
      memory.set(email, token);
      return token;
    }
  }
  const res = await request.post(`${BASE}/auth/login`, { data: { email, password } });
  if (!res.ok()) throw new Error(`login failed: ${res.status()}`);
  const data = (await res.json()) as { token: string };
  cacheToken(email, data.token);
  return data.token;
}
