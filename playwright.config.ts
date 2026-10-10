import { defineConfig } from '@playwright/test';

/**
 * SLPM E2E 冒烟测试配置。
 * 前置：后端 8080 + 前端 3000 已启动（npm run dev）。
 * 运行：npx playwright test
 */
export default defineConfig({
  testDir: './e2e',
  // R2 收官：开发机高负载（会议软件/多进程同跑）下整轮可慢一倍，60s 用例超时
  // 会在"任务编辑/评论"这类多步交互用例上累积超时（单跑必过）。90s 只影响
  // 慢环境下的等待上限，不掩盖真实回归（断言失败仍即时失败）。
  timeout: 90_000,
  retries: 1,
  workers: 1,
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
  ],
});
