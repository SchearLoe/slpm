import { defineConfig } from '@playwright/test';

/**
 * SLPM E2E 冒烟测试配置。
 * 前置：后端 8080 + 前端 3000 已启动（npm run dev）。
 * 运行：npx playwright test
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  // R2.1：套件扩到 35 用例后，同机（vite + 后端 + chromium）负载下出现约 1 次/轮的
  // 随机用例超时（失败者每轮轮换、单跑必过、无 429/断言错误）—— 典型的资源竞争抖动。
  // retries=1 只吸收这类环境抖动：真回归两轮都会在同一处失败，不会被掩盖；
  // 重试过的用例在报告中标记 flaky，可追踪。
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
