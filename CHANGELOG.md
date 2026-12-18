# 变更记录

## 0.2.0 — 阶段 1：工程骨架与双模式 UI（2026-12-18）

### 新增

- 新增包：`@videostudio/ui`（Panel/Button/Toolbar/KeyValue/Placeholder + 全局样式）、`@videostudio/runtime`（RuntimeAdapter 契约 + Web 实现）、`@videostudio/editor-basic`、`@videostudio/editor-pro`、`@videostudio/editor-shell`（外壳编排、快捷键、运行时能力显示）。
- 新增 `apps/desktop`：Tauri 2 桌面壳（`src-tauri` Rust 工程、能力清单、图标源生成脚本）。
- 新增 `scripts/generate-icon.ps1`、`scripts/build-desktop.ps1`。
- 工程工具：ESLint flat config、Prettier、jsdom + React Testing Library、`lint`/`format` 脚本。
- 组件测试：`packages/editor-shell/src/editor-shell.test.tsx`（双模式状态保留、撤销/重做、快捷键）。

### 变更

- `apps/web` 改为薄入口（创建 store 与运行时后渲染 `EditorShell`）；样式迁入 `packages/ui/src/styles.css`。
- TypeScript 固定为 **6.0.x**（`typescript-eslint` 尚不支持 TS 7，会导致 lint 无法运行）。
- `packages/core` 的 `projectContentFingerprint` 改为显式删除 `updatedAt`，避免未使用变量。

### 测试与构建

- `corepack pnpm lint`：通过。
- `corepack pnpm typecheck`：7 个包 + 2 个应用，共 9 个 typecheck 目标全部通过。
- `corepack pnpm test`：5 个测试文件、52 条用例通过。
- `corepack pnpm build`：Web 与桌面前端构建均通过。
- 桌面端：`scripts/build-desktop.ps1` 产出 Debug 可执行文件并实机启动（窗口标题 VideoStudio，界面正常渲染）。

### 未完成（按阶段计划）

- 媒体导入、时间轴编辑、预览、保存、导出（阶段 2）。
- Windows 安装包（NSIS/MSI）与实机安装验证（阶段 3）。
- Playwright E2E（阶段 2 接入）。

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
