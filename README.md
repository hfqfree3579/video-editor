# VideoStudio

轻量级、跨平台视频剪辑软件（Web + Windows 桌面，架构兼容 macOS）。当前处于 **阶段 0：现状审查与正式架构设计**，仓库内为设计文档 + 可运行的最小骨架，尚未实现剪辑功能。

## 目录

```text
apps/web/            Vite + React 应用（阶段 1 起接入 Basic/Pro 外壳）
packages/core/       统一工程模型、时间/帧率、校验、迁移、命令
packages/state/      Zustand store + 撤销/重做历史
docs/                设计文档（见下方索引）
```

## 环境要求

| 工具 | 版本要求 | 说明 |
| --- | --- | --- |
| Node.js | ≥ 20（本机实测 24.17.0） | 自带 corepack |
| pnpm | 由 `packageManager` 固定（12.29.0） | 通过 `corepack pnpm` 调用，无需全局安装 |
| Rust + MSVC + Windows SDK | 仅桌面端需要（阶段 1 起） | 本机已具备（Rust 1.88 / VS 2022 / SDK 10.0.26100） |
| FFmpeg | 阶段 2 起 | 当前未安装，由脚本下载并校验（阶段 3 固化） |

## 安装与启动

```powershell
corepack pnpm install        # 安装依赖
corepack pnpm dev            # 启动 Web 开发服务器 http://localhost:5173
```

## 校验命令

```powershell
corepack pnpm typecheck      # 全仓 TypeScript 类型检查
corepack pnpm test           # Vitest 单元测试
corepack pnpm build          # 构建 Web（tsc --noEmit + vite build）
```

> 阶段 0 尚未接入 ESLint 与 E2E（计划在阶段 1/2 落地），因此 `lint`、`test:e2e` 暂不可执行。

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

## 当前能力状态

| 能力 | 状态 |
| --- | --- |
| 统一工程模型 + 校验 + 迁移骨架 | 已实现（含单测） |
| 命令系统 / 撤销重做 | 已实现（含事务组合并） |
| Basic / Pro 模式切换（状态保留） | 已实现（含单测） |
| 媒体导入、预览、导出、桌面打包 | 未实现（阶段 2 / 3） |

## 许可

仓库内代码与文档为本项目自有内容。第三方依赖与 FFmpeg 的许可证、分发义务见 `docs/risks-and-licenses.md`。
