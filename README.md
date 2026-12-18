# VideoStudio

轻量级、跨平台视频剪辑软件（Web + Windows 桌面，架构兼容 macOS）。当前处于 **阶段 1：工程骨架与双模式 UI**：双模式外壳、命令系统、状态管理与两端启动已可用；剪辑、导入与导出尚未实现。

## 目录

```text
apps/web/            Vite + React（浏览器运行）
apps/desktop/        Tauri 2 桌面壳（src-tauri 为 Rust 工程）
packages/core/       统一工程模型、时间/帧率、校验、迁移、命令
packages/state/      Zustand store + 撤销/重做历史
packages/runtime/    RuntimeAdapter 契约 + Web 实现
packages/ui/         无业务状态的通用组件与全局样式
packages/editor-basic/  基础模式外壳
packages/editor-pro/    专业模式外壳
packages/editor-shell/  外壳编排、快捷键、运行时能力显示
docs/                设计文档（见下方索引）
```

## 环境要求

| 工具 | 版本要求 | 说明 |
| --- | --- | --- |
| Node.js | ≥ 20（本机 24.17.0） | 自带 corepack |
| pnpm | 由 `packageManager` 固定（12.29.0） | 通过 `corepack pnpm` 调用，无需全局安装 |
| TypeScript | 6.0.x | 固定在 6.x：`typescript-eslint` 尚不支持 TS 7 |
| Rust + MSVC + Windows SDK | 仅桌面端（Rust 1.88 / VS 2022 / SDK 10.0.26100） | WebView2 运行时需存在 |
| FFmpeg | 阶段 2 起 | 当前未安装，阶段 3 固化为随包分发并校验 SHA-256 |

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

桌面端本地构建（阶段 1 已验证 Debug 产物可启动，正式安装包属阶段 3）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\generate-icon.ps1
corepack pnpm --filter @videostudio/desktop exec tauri icon src-tauri/app-icon.png
powershell -ExecutionPolicy Bypass -File scripts\build-desktop.ps1
```

> `build-desktop.ps1` 会把 `CARGO_HOME` 指向项目内 `.cargo-home`：本机用户级 cargo 配置的镜像索引返回 404，改用 crates.io 稀疏索引以保证构建可复现。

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
| RuntimeAdapter 契约 + Web 实现 | 已实现（文件对话框/保存/日志） |
| Tauri 2 桌面外壳启动 | 已实现（Debug 构建） |
| 媒体导入、预览、时间轴编辑、导出 | 未实现（阶段 2） |
| Windows 安装包 | 未实现（阶段 3） |

> 界面中所有“阶段 2 接入”的空白区域均为明确的占位说明，不存在无响应按钮或伪造数据。

## 许可

仓库内代码与文档为本项目自有内容。第三方依赖与 FFmpeg 的许可证、分发义务见 `docs/risks-and-licenses.md`。
