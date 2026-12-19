# VideoStudio Local 阶段 1 报告

- 报告日期：2026-12-18
- 对应任务书：《VideoStudio Local 正式开发任务书 TRAE 执行版 V1.0》阶段 1
- 结论口径：代码与自动化门禁已完成；**桌面 GUI 冒烟与真实媒体流程未执行**，因此不写"Windows 验收通过"。

---

## 1. 阶段名称

阶段 1：桌面骨架和编辑核心。

## 2. 阶段目标

在已有 Tauri 2 + React 基础上完成：

1. 统一工程模型 v2 与 v1 → v2 迁移；
2. 工程命令 / 撤销重做覆盖扩展；
3. Tailwind CSS + shadcn/ui 组件体系接入（渐进迁移）；
4. dnd-kit 接管"素材 → 时间轴"拖拽；
5. 本地设置、缓存目录、模型目录管理（真实读写）；
6. 新建 / 打开 / 保存 / 另存为 / 最近项目 / 备份 / 自动保存恢复；
7. 错误处理与结构化日志。

## 3. 新增文件清单

工程模型与运行时：

- `packages/runtime/src/settings.ts`：设置/恢复/备份/模型目录契约、默认值、范围收敛、Web 本地实现。
- `apps/desktop/src-tauri/src/paths.rs`：`%APPDATA%` / `%LOCALAPPDATA%` 目录约定。
- `apps/desktop/src-tauri/src/fsutil.rs`：原子写入、目录创建、时间戳、文件名清洗。
- `apps/desktop/src-tauri/src/settings.rs`：设置结构、normalize、读写。
- `apps/desktop/src-tauri/src/commands.rs`：11 个本地存储 Tauri 命令。

UI 与组件：

- `packages/ui/src/lib/utils.ts`（`cn`：clsx + tailwind-merge）。
- `packages/ui/src/button.tsx`、`dialog.tsx`、`input.tsx`、`label.tsx`、`progress.tsx`、`slider.tsx`、`switch.tsx`（shadcn/ui 风格，Radix + CVA）。
- `packages/editor-panels/src/SettingsDialog.tsx`：目录、自动保存、备份份数、日志级别、模型扫描、缓存清理。
- `packages/editor-panels/src/RecentProjectsDialog.tsx`：最近项目列表与打开。
- `packages/editor-shell/src/ErrorBoundary.tsx`：渲染错误边界。
- `apps/web/src/tailwind.css`、`apps/desktop/src/tailwind.css`：Tailwind v4 入口与 `@source` 扫描范围。

文档：

- `docs/PHASE_1_REPORT.md`（本文件）。

## 4. 修改文件清单

工程模型（`packages/core`）：

- `project.ts`：schemaVersion 2；新增 Sequence / Marker / Transition / Crop / SpeedPoint / AutomationPoint / MaskInstance / SubtitlePayload / AIMaskRef / ProjectSettings / AIJob；Clip、Track、MediaAsset、ExportPreset 扩展；新增 `activeSequence`、`updateActiveSequence`、`sequenceDurationUs`、`findSequence`。
- `migrations.ts`：内置 v1 → v2 迁移（画布/帧率/音频/轨道移入 `sequences[0]`，补齐新字段，未知字段保留）。
- `validate.ts`：v2 结构、引用、蒙版/效果白名单、裁切、转场、标记、设置校验，错误路径带 `sequences[i]`。
- `commands.ts`：轨道命令改为序列内操作；新增 `setTrackStateCommand`（静音/独奏/锁定/隐藏/增益/名称）。
- `ids.ts`：新增 `seq` / `msk` / `trs` / `mrk` ID 前缀。
- `project.test.ts`：v2 校验与迁移测试。

领域与状态：

- `packages/timeline/src/layout.ts`、`commands.ts`：序列化访问；`ClipPatch` 扩展到变换/裁切/效果/蒙版/关键帧/倍速；新增 `updateClipTransformCommand`、`updateClipCropCommand`。
- `packages/renderer/src/frame.ts`：求值改为读取当前序列；文本/字幕/调整轨参与图层排序。
- `packages/state/src/editor-store.ts`：适配 v2（不改变 UI 状态语义）。
- 上述包对应测试全部更新到 v2。

会话与面板（`packages/editor-panels`）：

- `session.ts`：本地设置加载、恢复目录自动保存、另存为、最近项目、备份、缓存清理、模型扫描、目录选择；启动异步初始化。
- `MediaPanel.tsx`：dnd-kit `useDraggable`。
- `TimelinePanel.tsx`：dnd-kit `useDroppable` 轨道容器与落点高亮；移除 HTML5 dataTransfer 拖拽。
- `ExportDialog.tsx`：迁移到 shadcn Dialog + Progress。
- `InspectorPanel.tsx`、`PreviewPanel.tsx`：序列字段访问。
- `index.ts`：导出新对话框。
- `session.test.ts`：恢复文件、另存为、最近项目、设置持久化、能力边界测试。

外壳（`packages/editor-shell`）：

- `EditorShell.tsx`：`DndContext` + 落点时间换算、错误边界、全局错误/未处理拒绝日志、挂载设置与最近对话框。
- `EditorHeader.tsx`：另存为、最近、设置入口。
- `useEditorShortcuts.ts`：序列帧率。
- `index.ts`、`editor-shell.test.tsx`。

运行时与应用：

- `packages/runtime/src/types.ts`：`RuntimeAdapter` 增加 `local`、`openProjectAt`、`saveProjectTextAs`、`pickDirectory`。
- `packages/runtime/src/web.ts`：Web 实现（不支持的能力返回 `null` 或 `supported:false`，不伪装成功）。
- `packages/runtime/src/index.ts`：导出设置契约。
- `apps/desktop/src/desktop-runtime.ts`：Rust 命令接入、原子保存、另存为、目录选择、按路径打开。
- `apps/desktop/src-tauri/src/lib.rs`：注册 11 个命令。
- `apps/web/src/main.tsx`、`apps/desktop/src/main.tsx`：Tailwind 样式入口。
- `apps/web/vite.config.ts`、`apps/desktop/vite.config.ts`：接入 `@tailwindcss/vite`。
- `apps/web/package.json`、`apps/desktop/package.json`、`packages/ui/package.json`、`packages/editor-panels/package.json`、`packages/editor-shell/package.json`、`pnpm-lock.yaml`：依赖新增。

样式与仓库配置：

- `packages/ui/src/styles.css`：移除旧 `.vs-btn`，新增拖拽反馈与错误边界样式。
- `packages/ui/src/controls.tsx`、`index.ts`：Button 改为 shadcn/CVA 实现并统一导出。
- `.prettierignore`、`.gitignore`：忽略 Tauri 生成目录 `apps/desktop/src-tauri/gen/`。

## 5. 删除文件清单及原因

- 无本阶段主动删除的源文件。
- 工作区差异中的 `packages/editor-shell/src/StageOneSelfCheck.tsx` 删除属于此前未提交的阶段 2 第一步改动，不是本阶段删除。

## 6. 已真实完成的功能

1. **统一工程模型 v2**：`schemaVersion = 2`；`sequences[]` 持有画布/帧率/音频/轨道/标记/转场；assets 顶层；Clip 含 masks / speedCurve / audioAutomation / aiMask / subtitle / crop / layerOrder；本地设置与 AI 任务字段。
2. **v1 → v2 迁移**：真实迁移链 + 单测（时间值、素材引用、未知顶层字段、`extra` 均保留）。
3. **校验器 v2**：序列/轨道/片段/蒙版/效果/裁切/转场/预设/设置校验，错误带完整路径。
4. **命令与撤销**：轨道与片段命令在 v2 上可逆；新增轨道状态命令、变换/裁切命令；测试断言 `revert(apply(doc))` 与原文档一致。
5. **Tailwind CSS + shadcn/ui**：Tailwind v4 接入两个应用；Button/Dialog/Input/Label/Progress/Slider/Switch 组件落地；导出对话框与新增对话框已迁移。
6. **dnd-kit**：素材条目可拖到任意轨道，落点按指针位置换算为时间并吸附到帧；轨道高亮。
7. **本地设置**：桌面端写入 `%APPDATA%\VideoStudio\settings.json`（原子写）；Web 端写入 localStorage；范围收敛（自动保存 1–120 秒、备份 1–20 份、日志级别白名单）。
8. **缓存目录管理**：目录可配置；桌面端"清理缓存"返回真实删除文件数。
9. **模型目录管理**：目录可配置；扫描子目录、统计大小、检测 `model.json`。
10. **工程 IO**：新建/打开/保存/另存为；桌面端临时文件 + 替换写入；打开时执行迁移与校验；错误可读。
11. **备份**：桌面端覆盖保存前写入备份目录，按修改时间保留 N 份并返回清理数量。
12. **自动保存/崩溃恢复**：按设置的间隔写入恢复目录（桌面）或 localStorage（Web）；启动检测并提示恢复/忽略，不静默覆盖。
13. **最近项目**：保存/打开后写入设置；顶栏入口列出并可按路径打开（桌面）。
14. **错误处理与日志**：React 错误边界；`window.error` / `unhandledrejection` 捕获；桌面端按日志级别过滤后追加到 `%LOCALAPPDATA%\VideoStudio\logs\videostudio.log`。

## 7. 未完成的功能

- 阶段 2 起的功能：ffprobe、缩略图、波形、代理、多轨专业编辑、PIP/文字/字幕 UI、效果/转场/关键帧/蒙版/速度曲线、FFmpeg MP4 导出。
- 阶段 3：模型下载、SHA-256 校验、安装/卸载、本地分割与语音识别。
- 安装器（NSIS/MSI）与 Windows 10/11 正式安装测试。

## 8. 仅部分完成的功能

- **预览质量设置**：字段已在设置中持久化，但预览降质未接入（避免当前 WebM 录制随预览分辨率降质）；阶段 2/5 随渲染管线接入。
- **模型目录管理**：只做目录配置、扫描与元数据检测；安装状态机、下载、校验未做（阶段 3）。
- **缓存目录管理**：目录配置与清理可用；缩略图/波形/代理缓存尚未产生（阶段 2）。
- **dnd-kit**：仅接管素材 → 时间轴；时间轴内片段移动仍使用既有指针拖拽（已可用，未重复实现）。
- **最近项目**：Web 端只能展示，不能按路径打开（浏览器安全限制，已明确提示）。
- **Tauri 权限**：`fs` 仍为 `**` 读写（工程/媒体/导出需要）；最小化收紧安排在阶段 5 与打包一并完成。

## 9. 测试命令

```powershell
corepack pnpm format
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
# Rust（apps/desktop/src-tauri）
$env:RUSTUP_TOOLCHAIN='1.94.0'; $env:CARGO_HOME='E:\视频剪切工具\.cargo-home'; cargo check
$env:RUSTUP_TOOLCHAIN='1.94.0'; $env:CARGO_HOME='E:\视频剪切工具\.cargo-home'; cargo build
```

## 10. 测试结果

| 命令 | 结果 |
| --- | --- |
| `corepack pnpm format` | 通过（All matched files use Prettier code style） |
| `corepack pnpm lint` | 通过（0 error / 0 warning） |
| `corepack pnpm typecheck` | 通过（12 个目标全部 Done） |
| `corepack pnpm test` | 通过：11 个测试文件，108 个用例 |
| `corepack pnpm build` | 通过：web 与 desktop 的 `tsc --noEmit && vite build` 成功 |
| `cargo check` | 通过（无错误、无警告） |
| `cargo build`（Debug） | 通过，产物 `apps/desktop/src-tauri/target/debug/videostudio-desktop.exe`（15,343,104 字节） |

说明：jsdom 测试会输出 `HTMLCanvasElement getContext` 未实现的提示，这是测试环境缺少画布实现导致的无害告警，不影响断言结果。

## 11. 未执行的测试

- 桌面 GUI 启动冒烟（未启动窗口，未经人工点击验证）。
- 桌面端真实媒体导入、预览播放、WebM 导出（无 GUI 操作）。
- 真实 v1 工程文件（用户历史文件）迁移；本阶段仅用构造的 v1 JSON 验证。
- 备份目录保留 N 份的真实文件系统验证（仅有编译与代码路径检查）。
- Windows 11 实测、安装器安装/升级/卸载、断网 AI、性能测试。
- 以上均记为：**未执行**。

## 12. 构建命令

```powershell
corepack pnpm build
$env:RUSTUP_TOOLCHAIN='1.94.0'; $env:CARGO_HOME='E:\视频剪切工具\.cargo-home'; cargo build
```

## 13. 构建结果

- 前端：`apps/web/dist`、`apps/desktop/dist` 生成成功。
- 桌面 Debug：`cargo build` 成功（dev profile，30.31 s）。
- 未执行 `cargo tauri build`（NSIS/MSI 安装包）。

## 14. 构建产物位置

- `apps/web/dist/`（index.html + assets）
- `apps/desktop/dist/`（index.html + assets）
- `apps/desktop/src-tauri/target/debug/videostudio-desktop.exe`

## 15. Windows 实测情况

未执行。仅完成编译与自动化测试；未启动桌面窗口进行人工操作，因此**不声明** Windows 验收通过。

## 16. 性能情况

未测量。本阶段未做性能基准；已知成本点：

- `pnpm build` 产物 JS 约 417–421 kB（gzip 约 135 kB）；
- 桌面 Debug 可执行文件约 15.3 MB（未压缩，Debug 配置）。

## 17. 已知问题

1. 启动时设置/恢复文件为异步读取，若用户在读取完成前立即编辑，首次自动保存间隔可能使用默认 2 秒而非用户设置值。
2. 桌面端工程保存采用"临时文件 + rename（Windows 目标存在时先删除再重命名）"，不是操作系统级原子替换；断电窗口极小但存在。
3. Tauri `fs` 权限仍为 `**`，未按目录收紧。
4. Web 端的"清理缓存/备份/目录选择"不可用，UI 以禁用与文字说明标出。
5. 设置中的预览质量暂无 UI 与渲染效果（见"仅部分完成"）。
6. 错误边界只能捕获渲染期错误；会话创建阶段异常仍可能冒泡到全局。

## 18. 风险

- **工程模型迁移风险**：v2 为破坏性结构变更，虽然迁移有单测，但尚未用真实用户 v1 工程验证；建议阶段 2 开始时用历史工程做一次真实打开验证。
- **UI 迁移风险**：Button/Dialog 替换为 shadcn 实现后视觉与间距变化，尚未做人工视觉验收。
- **拖拽回归风险**：HTML5 拖拽替换为 dnd-kit 后，仅做类型与单测，未做人工拖拽验证。
- **权限风险**：宽泛 fs 权限在正式发布前必须收紧。
- **恢复策略风险**：恢复文件与工程文件不同目录，用户可能误以为"已保存"；UI 已用保存状态与提示区分，仍需人工确认。

## 19. 用户复现步骤

开发模式：

```powershell
corepack pnpm install
corepack pnpm dev            # Web：http://localhost:5173
corepack pnpm dev:desktop    # 桌面：需要 Rust 1.94.0 与 MSVC
```

验证点：

1. 启动后顶栏出现"新建/打开/保存/另存为/最近/设置/导出"。
2. 基础/专业模式切换，工程名、播放头、缩放、选中与撤销栈不变化。
3. 打开"设置"：修改自动保存间隔、备份份数、日志级别，关闭后重新打开仍保留（桌面端检查 `%APPDATA%\VideoStudio\settings.json`）。
4. 保存工程后关闭并重新打开：轨道、片段、属性一致；再次保存时备份目录出现 `*.vsproj.bak`。
5. 修改工程后等待自动保存，强制结束程序再启动：出现"发现未保存草稿"提示，可恢复或忽略。
6. 从素材库拖拽素材到轨道：片段落在指针位置并吸附到帧。
7. 撤销/重做：片段移动、裁剪、分割、轨道增删、静音可回退。

桌面可执行文件：

```powershell
.\apps\desktop\src-tauri\target\debug\videostudio-desktop.exe
```

## 20. 阶段验收结果

| 验收项 | 结果 |
| --- | --- |
| 软件能够启动 | 代码与构建具备；**GUI 启动未实测**，不写通过 |
| Basic / Pro 可切换 | 自动化测试通过（模式切换不改变 doc / 播放头 / 选中 / 缩放 / 历史） |
| 切换不丢失数据 | 自动化测试通过 |
| 工程可保存并重新打开 | 序列化/反序列化 + 迁移 + 校验单测通过；桌面真实文件往返**未实测** |
| 基础 Undo/Redo 真实可用 | 自动化测试通过（命令可逆、历史合并、上限） |
| 设置/缓存/模型目录可配置并真实读写 | 代码完成；桌面真实目录读写**未实测** |
| 错误处理与日志 | 代码完成；日志落盘**未实测** |

阶段结论：**自动化门禁全部通过，功能代码完成；Windows GUI 实测未执行，暂不能判定阶段验收通过。** 按任务书要求在此暂停，等待确认后再进入阶段 2。
