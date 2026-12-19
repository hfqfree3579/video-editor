# VideoStudio

轻量级、跨平台视频剪辑软件（Web + Windows 桌面，架构兼容 macOS）。当前处于 **阶段 2：V1 剪辑最小闭环**：已打通「导入素材 → 单视频轨/音频轨编辑 → 预览播放 → 保存/打开工程 → 导出」链路；导出现阶段为 WebM（MediaRecorder），MP4（FFmpeg/WebCodecs）在阶段 3 接入。PIP、文字与多轨叠加尚未实现。

## 任务书基线（阶段 0，2026-12-18）

新任务书《VideoStudio Local 正式开发任务书 TRAE 执行版 V1.0》已生效，阶段 0 基线文档：

- [技术架构](docs/ARCHITECTURE.md)
- [统一工程模型](docs/PROJECT_MODEL.md)
- [本地 AI 模型选型](docs/AI_MODEL_SELECTION.md)
- [离线与隐私](docs/OFFLINE_AND_PRIVACY.md)
- [Windows 打包](docs/WINDOWS_PACKAGING.md)
- [开发路线图](docs/ROADMAP.md)
- [风险清单](docs/RISK_REGISTER.md)

旧文档（`product-requirements.md`、`architecture.md`、`project-format.md`、`feature-roadmap.md`、`testing.md`、`release-and-packaging.md`）保留用于追溯；冲突处以新基线为准。

## 目录

```text
apps/web/            Vite + React（浏览器运行）
apps/desktop/        Tauri 2 桌面壳（src-tauri 为 Rust 工程）
packages/core/       统一工程模型、时间/帧率、校验、迁移、素材与轨道命令
packages/timeline/   时间轴布局纯函数（移动/裁剪/分割/吸附）与片段命令
packages/renderer/   CompositionFrame 求值 + Canvas2D 预览渲染
packages/export/     导出任务状态机 + WebM 录制（MediaRecorder）
packages/state/      Zustand store + 撤销/重做历史
packages/runtime/    RuntimeAdapter 契约、Web 实现、媒体探测
packages/ui/         无业务状态的通用组件与全局样式
packages/editor-panels/ 媒体库、预览、时间轴、检查器、导出与会话控制
packages/editor-basic/  基础模式外壳
packages/editor-pro/    专业模式外壳
packages/editor-shell/  外壳编排、快捷键、会话创建
docs/                设计文档（见下方索引）
```

## 环境要求

| 工具 | 版本要求 | 说明 |
| --- | --- | --- |
| Node.js | ≥ 20（本机 24.17.0） | 自带 corepack |
| pnpm | 由 `packageManager` 固定（12.29.0） | 通过 `corepack pnpm` 调用，无需全局安装 |
| TypeScript | 6.0.x | 固定在 6.x：`typescript-eslint` 尚不支持 TS 7 |
| Rust + MSVC + Windows SDK | 仅桌面端（**Rust 1.94.0** / VS 2022 / SDK 10.0.26100） | Tauri 2.13 要求 ≥1.92，`tauri-plugin-dialog/fs` 要求 ≥1.94；WebView2 运行时需存在 |
| FFmpeg | 阶段 3 起 | 尚未集成；阶段 2 导出使用浏览器 MediaRecorder（WebM） |

## 安装与启动

```powershell
corepack pnpm install          # 安装依赖
corepack pnpm dev              # Web: http://localhost:5173
corepack pnpm dev:desktop      # 桌面: Tauri 开发窗口（dev 服务器 5174）
```

## 校验命令

```powershell
corepack pnpm lint             # ESLint（flat config）
corepack pnpm typecheck        # 全仓 tsc --noEmit
corepack pnpm test             # Vitest（node + jsdom 组件测试）
corepack pnpm build            # 构建 Web + 桌面前端资源
corepack pnpm format           # Prettier 检查（format:write 自动修复）
```

桌面端本地构建（Debug 产物已验证可构建，正式安装包属阶段 3）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\generate-icon.ps1
corepack pnpm --filter @videostudio/desktop exec tauri icon src-tauri/app-icon.png
powershell -ExecutionPolicy Bypass -File scripts\build-desktop.ps1
```

> `build-desktop.ps1` 会把 `CARGO_HOME` 指向项目内 `.cargo-home`：本机用户级 cargo 配置的镜像索引返回 404，改用 crates.io 稀疏索引以保证构建可复现；并使用 `RUSTUP_TOOLCHAIN=1.94.0`（插件 MSRV 要求）。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [docs/product-requirements.md](docs/product-requirements.md) | 产品定位、V1 纳入/不纳入范围、验收口径 |
| [docs/architecture.md](docs/architecture.md) | 现状审查、技术决策与替代方案、目录与模块边界 |
| [docs/project-format.md](docs/project-format.md) | `.vsproj` 工程格式规范、校验、迁移、自动保存 |
| [docs/rendering.md](docs/rendering.md) | 求值契约、坐标与变换、预览与导出管线 |
| [docs/feature-roadmap.md](docs/feature-roadmap.md) | V1~V4 功能拆解与状态 |
| [docs/testing.md](docs/testing.md) | 测试分层、导出断言、手工冒烟、CI |
| [docs/release-and-packaging.md](docs/release-and-packaging.md) | Windows 构建、FFmpeg 分发、发布检查清单 |
| [docs/risks-and-licenses.md](docs/risks-and-licenses.md) | 风险登记册与许可证清单 |

## 能力状态

| 能力 | 状态 |
| --- | --- |
| 统一工程模型 + 校验 + 迁移骨架 | 已实现（含单测） |
| 命令系统 / 撤销重做 / 事务组合并 | 已实现（含单测） |
| Basic / Pro 双外壳与状态保留 | 已实现（含组件测试） |
| RuntimeAdapter 契约 + Web 实现 | 已实现（工程读写、媒体选择、导出保存、日志） |
| Tauri 2 桌面外壳 + 原生打开/保存 | 已实现（Debug 构建通过；GUI 冒烟待人工执行） |
| 媒体导入与真实元数据探测（时长/分辨率） | 已实现（视频/音频/图片；缩略图未实现） |
| 时间轴：添加/移动/裁剪/分割/删除/吸附/缩放 | 已实现（命令可撤销） |
| 预览播放：Canvas 合成 + 音视频同步 | 已实现（单视频轨 + 音频轨） |
| 播放/暂停/定位、音量、轨道静音 | 已实现 |
| 工程保存 / 打开 / 自动保存草稿与恢复提示 | 已实现（Web 端 IndexedDB 未接入，使用 localStorage 草稿） |
| 导出（WebM，真实进度/取消/错误） | 已实现（MediaRecorder 实时录制） |
| 导出 MP4（FFmpeg / WebCodecs） | 未实现（阶段 3） |
| PIP / 文字 / 多轨叠加 | 未实现（阶段 2 后续） |
| 缩略图、波形、素材重定位、E2E/导出断言脚本 | 未实现 |
| Windows 安装包 | 未实现（阶段 3） |

> 界面中所有未实现能力均以文字明示阶段，不存在无响应按钮或伪造数据。导出面板会明确写出当前容器为 WebM 及 MP4 的接入阶段。

## 许可

仓库内代码与文档为本项目自有内容。第三方依赖与 FFmpeg 的许可证、分发义务见 `docs/risks-and-licenses.md`。
