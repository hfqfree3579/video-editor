# 变更记录

## 0.1.0 — 阶段 0：现状审查与正式架构设计（2026-12-18）

### 新增

- Monorepo 骨架：pnpm workspace（`apps/web`、`packages/core`、`packages/state`）。
- `packages/core`：工程模型（schemaVersion=1）、整数微秒 + 有理数帧率时间体系、工程校验、版本迁移注册表、工程读写、命令系统、ID 规则。
- `packages/state`：Zustand store、撤销/重做历史（支持事务组合并）。
- `apps/web`：可运行骨架页面（工程信息、模式切换、添加轨道、撤销/重做、播放头）。
- 文档：`product-requirements.md`、`architecture.md`、`project-format.md`、`rendering.md`、`feature-roadmap.md`、`testing.md`、`release-and-packaging.md`、`risks-and-licenses.md`。
- 根目录 `README.md`、`CHANGELOG.md`、`tsconfig.base.json`、`vitest.config.ts`、`.gitignore`。

### 测试与构建

- `corepack pnpm typecheck`：3 个包全部通过。
- `corepack pnpm test`：4 个测试文件、49 条用例全部通过。
- `corepack pnpm build`：Web 生产构建通过（Vite 8.4.4）。

### 未完成（按阶段计划）

- ESLint / Playwright 接入（阶段 1 / 2）。
- 媒体导入、预览、导出、Tauri 桌面端（阶段 1 / 2 / 3）。
- FFmpeg 集成与 Windows 打包（阶段 2 / 3）。
