import { defineConfig } from 'vitest/config';

// 阶段 0 只跑纯逻辑单测（node 环境），组件测试在阶段 1 接入 jsdom。
export default defineConfig({
  test: {
    environment: 'node',
    include: ['packages/**/src/**/*.test.ts', 'apps/**/src/**/*.test.ts'],
  },
});
