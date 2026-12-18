import { defineConfig } from 'vitest/config';

// 纯逻辑单测运行在 node；需要 DOM 的测试文件用 `// @vitest-environment jsdom` 单独声明。
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'packages/**/src/**/*.test.ts',
      'packages/**/src/**/*.test.tsx',
      'apps/**/src/**/*.test.ts',
      'apps/**/src/**/*.test.tsx',
    ],
  },
});
