# VideoStudio

轻量级、跨平台视频剪辑软件（Web + Windows 桌面，架构兼容 macOS）。当前状态：**阶段 2 编辑主流程已完成，并已产出可安装的 Windows 应用**。桌面端内置 FFmpeg n8.1.4（LGPL），打通「导入素材（ffprobe 真实元数据）→ 多轨时间轴编辑 → 预览播放 → 保存/打开工程 → 真实导出 MP4（H.264 + AAC）」全链路；文字、字幕、SRT、转场、效果、PIP 均已进入预览与最终 MP4。已构建 NSIS 安装包并在本机完成端到端 GUI 冒烟，证据见 [打包与冒烟报告](docs/PACKAGING_AND_SMOKE_REPORT.md)。溶解转场、文字逐字动画、代理素材与本地 AI 尚未实现。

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
| FFmpeg / ffprobe | n8.1.4 LGPL（已内置） | 位于 `apps/desktop/src-tauri/resources/bin`，随安装包分发；来源 URL、SHA-256 与编码器清单见同目录 `FFMPEG_BUILD.json` |

## 安装与启动

```powershell
corepack pnpm install          # 安装依赖
corepack pnpm dev              # Web: http://localhost:5173
corepack pnpm dev:desktop      # 桌面: Tauri 开发窗口（dev 服务器 5174）
```

## 安装包（直接使用）

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-desktop.ps1 -Bundle
```

产物：`apps/desktop/src-tauri/target/release/bundle/nsis/VideoStudio Local_0.1.0_x64-setup.exe`（约 81 MB，内含 ffmpeg/ffprobe）。

- 安装包未签名，首次运行会出现 SmartScreen 提示，选择「更多信息 → 仍要运行」。
- WebView2 采用 `downloadBootstrapper`：目标机器没有 WebView2 时需要联网安装。
- 安装后使用流程：导入媒体 → 加到时间轴 → 添加文字/效果/转场 → 导出（选择 `.mp4` 路径）；导出完成后面板会显示实际编码器与文件大小。
- 安装目录内含 `resources/licenses/`（FFmpeg LGPLv3 全文、OpenH264 BSD 全文、`THIRD-PARTY-NOTICES.md`）与 `resources/bin/SHA256SUMS`（随包二进制校验值）。
- 卸载：安装目录下的 `uninstall.exe`（用户工程与素材不会被删除）。

## 校验命令

```powershell
corepack pnpm lint             # ESLint（flat config）
corepack pnpm typecheck        # 全仓 tsc --noEmit
corepack pnpm test             # Vitest（node + jsdom 组件测试）
corepack pnpm build            # 构建 Web + 桌面前端资源
corepack pnpm format           # Prettier 检查（format:write 自动修复）
```

桌面端本地构建（Debug 产物与 NSIS 安装包均已验证）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\generate-icon.ps1
corepack pnpm --filter @videostudio/desktop exec tauri icon src-tauri/app-icon.png
powershell -ExecutionPolicy Bypass -File scripts\build-desktop.ps1            # Debug，无安装包
powershell -ExecutionPolicy Bypass -File scripts\build-desktop.ps1 -Bundle    # Release + NSIS 安装包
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
| [docs/PHASE_1_REPORT.md](docs/PHASE_1_REPORT.md) | 阶段 1 报告（工程骨架、双模式 UI、Tauri 桌面壳） |
| [docs/PHASE_2_REPORT.md](docs/PHASE_2_REPORT.md) | 阶段 2 报告（FFmpeg/ffprobe、真实 MP4、文字/字幕/转场/效果） |
| [docs/PACKAGING_AND_SMOKE_REPORT.md](docs/PACKAGING_AND_SMOKE_REPORT.md) | 安装包构建与安装后 GUI 冒烟报告 |

## 能力状态

| 能力 | 状态 |
| --- | --- |
| 统一工程模型 + 校验 + 迁移骨架 | 已实现（含单测） |
| 命令系统 / 撤销重做 / 事务组合并 | 已实现（含单测） |
| Basic / Pro 双外壳与状态保留 | 已实现（含组件测试） |
| RuntimeAdapter 契约 + Web 实现 | 已实现（工程读写、媒体选择、导出保存、日志） |
| Tauri 2 桌面外壳 + 原生打开/保存 | 已实现（Debug / Release 均构建通过，安装后 GUI 冒烟通过） |
| 媒体导入与 ffprobe 真实探测 | 已实现（视频/音频/图片；时长/分辨率/帧率/编码/采样率） |
| 真实缩略图与音频波形 | 已实现（ffmpeg 抽帧 + PCM 峰值） |
| 素材管理 | 已实现（搜索、类型筛选、缺失标记与重新定位）；代理与分组未实现 |
| 时间轴 | 已实现（移动/裁剪/分割/删除/吸附/缩放/复制粘贴/轨道静音·独奏·隐藏·锁定）；多选未实现 |
| 预览播放 | 已实现（Canvas 合成、播放/暂停/停止/逐帧/音量/画质/缩放） |
| 文字与字幕 | 已实现（字体/字号/颜色/对齐/描边/背景/阴影、SRT 导入导出）；逐字动画与阴影模糊未实现 |
| 转场 | 已实现（淡入淡出、擦除）；溶解未实现 |
| 效果 | 已实现（亮度/对比度/饱和度/色温/模糊，可启停与排序） |
| 导出 MP4（FFmpeg H.264 + AAC） | 已实现（h264_mf 优先、libopenh264 回退、真实进度/取消、导出后 ffprobe 校验） |
| 导出 WebM（MediaRecorder） | 已实现（Web 端） |
| 工程保存 / 打开 / 自动保存草稿 | 已实现（原子写入、最近项目、备份；Web 端草稿仍用 localStorage） |
| Windows 安装包（NSIS） | 已构建并在本机安装冒烟通过，随包附带许可证与 SHA256SUMS；MSI、代码签名、依赖逐项许可清单未完成 |
| 本地 AI（人像分割 / 语音字幕） | 未实现（阶段 3） |

> 界面中所有未实现能力均以文字明示阶段，不存在无响应按钮或伪造数据。

## 许可

仓库内代码与文档为本项目自有内容。第三方依赖与 FFmpeg 的许可证、分发义务见 `docs/risks-and-licenses.md`。
