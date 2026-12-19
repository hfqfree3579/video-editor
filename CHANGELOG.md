# 变更记录

## 0.3.0 — 阶段 2（第一步）：单视频轨 + 音频 + 导出最小闭环（2026-12-18）

### 新增

- 新增包：`@videostudio/timeline`（片段布局纯函数：重叠判定、顺延放置、吸附、裁剪、分割；片段增删/移动/裁剪/分割/静音命令）、`@videostudio/renderer`（`CompositionFrame` 求值 + Canvas2D 绘制）、`@videostudio/export`（导出状态机 + MediaRecorder WebM 录制）、`@videostudio/editor-panels`（会话控制、媒体库、预览、时间轴、检查器、导出面板、草稿提示）。
- `core`：新增 `createMediaAsset` 与 `addAssetCommand` / `removeAssetCommand`（移除素材时同步移除引用片段，可完整撤销）。
- `state`：新增 `isPlaying`、`setPlaying`、`loadDoc`（打开/新建/恢复草稿时重置历史与选中）。
- `runtime`：`RuntimeAdapter` 扩展 `pickMediaFiles` / `adoptMediaFiles` / `saveExportFile` / `releaseMediaUrl`；新增真实媒体探测 `probeMediaUrl`（HTMLMediaElement/Image，失败给可读原因）、类型推断与 MIME 映射。
- 桌面端：接入 Tauri 官方 `dialog` + `fs` 插件，实现原生打开/保存工程、选择媒体（读取为 Blob）、导出文件另存；`capabilities/default.json` 增加对应权限；Rust 工具链固定 1.94.0（插件 MSRV）。
- UI：顶栏工程操作（新建/打开/保存/导出）、保存状态、撤销重做、模式切换；媒体库（点击/拖放导入、加入时间轴、移除）；预览画布（求值渲染 + 播放/暂停/定位）；时间轴（轨道头、片段拖拽移动/左右裁剪、播放头、缩放、吸附、分割、删除、添加/删除轨道、静音）；检查器（起点/时长/音量/画面适配/分割删除）；导出面板（真实进度、取消、错误、能力边界说明）；草稿恢复提示。
- 快捷键：Space 播放/暂停、Ctrl+S 保存、Ctrl+O 打开、Ctrl+E 导出、Delete/Backspace 删除片段、←/→ 按帧移动、Home/End、Ctrl+Z/Ctrl+Shift+Z/Ctrl+Y。
- 测试：`timeline` 布局与命令 20 例、`renderer` 求值 5 例、`export` 状态机与 MIME 5 例、`runtime` 探测 6 例、`core`/`state` 追加素材与 `loadDoc` 用例；组件测试覆盖 Space/Delete/导出面板。
- 自动保存：文档变更后 2 秒去抖写入 `localStorage` 草稿；启动时展示“恢复草稿/忽略”，不会静默覆盖工程。

### 变更

- `editor-shell` 移除阶段 1 临时自检面板，改由正式顶栏与面板承载；`BasicShell`/`ProShell` 接收同一 `EditorSession`，布局不同、数据与命令完全一致。
- `scripts/build-desktop.ps1` 改为纯 ASCII 注释（Windows PowerShell 5 读取无 BOM UTF-8 会解析失败），工具链切换为 1.94.0。
- 工程保存：Web 端 File System Access 会缓存已选文件句柄，重复保存不再弹窗；桌面端缓存路径。

### 测试与构建

- `corepack pnpm lint`：通过。
- `corepack pnpm typecheck`：12 个 workspace 目标全部通过。
- `corepack pnpm test`：11 个测试文件、99 条用例通过。
- `corepack pnpm build`：Web 与桌面前端构建均通过。
- `scripts/build-desktop.ps1`：Debug 产物构建成功（`apps/desktop/src-tauri/target/debug/videostudio-desktop.exe`）。

### 已知问题 / 未完成（如实记录）

- 导出现阶段只有 **WebM（MediaRecorder，VP9/VP8 + Opus）**，且为实时录制；**MP4（FFmpeg 或 WebCodecs）尚未实现**，属阶段 3。未做 ffprobe 产物断言脚本。
- 桌面端 GUI 冒烟（启动→导入→编辑→保存→导出）尚未执行，需按阶段流程人工/授权后进行。
- 桌面端媒体通过 `fs.readFile` 读入内存再建 Blob（保证 WebAudio 可录制同源音频）；超大文件内存占用高，后续改 asset 协议或 FFmpeg 解码。
- 预览音量对片段增益 >1 的部分只按 1.0 播放（`HTMLMediaElement.volume` 上限），导出同样受此限制。
- 缩略图、波形、素材缺失后的“重新定位”未实现（缺失仅提示与重新导入）；PIP、文字、多轨叠加未实现。
- 自动保存使用 `localStorage`（非 IndexedDB）；草稿恢复后再次启动仍会提示，直到下次保存或忽略。
- 工程“另存为”与“保存”共用同一入口：桌面端首次保存选路径，之后直接覆盖原路径；需要“另存为”按钮时再补。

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
