# VideoStudio Local 技术架构（阶段 0 基线）

- 文档版本：v1.0（阶段 0，2026-12-18）
- 依据：`《VideoStudio Local 正式开发任务书 TRAE 执行版 V1.0.txt》`
- 目标平台：Windows 10 / Windows 11 x64（正式验收平台）
- 文档地位：本文件与 `PROJECT_MODEL.md`、`AI_MODEL_SELECTION.md`、`OFFLINE_AND_PRIVACY.md`、`WINDOWS_PACKAGING.md`、`ROADMAP.md`、`RISK_REGISTER.md` 构成阶段 0 的新基线。
- 与旧文档关系：阶段 0/1 产出的 `docs/product-requirements.md`、`docs/architecture.md`、`docs/project-format.md`、`docs/feature-roadmap.md`、`docs/testing.md`、`docs/release-and-packaging.md` 保留不删除；与本任务书冲突之处，以本文件及同批 7 份文档为准。

---

## 1. 现有仓库审查

### 1.1 仓库事实

| 项 | 现状 |
| --- | --- |
| 路径 | `E:\视频剪切工具` |
| Git 历史 | 2 个提交：`9e87f54`（阶段 0 骨架）、`df00571`（阶段 1 双壳 UI） |
| 工作区 | 存在**未提交**的阶段 2 第一步改动（媒体导入/时间轴/预览/WebM 导出/桌面文件对话框），未删除、未回滚 |
| 包管理 | pnpm workspace（`apps/*`、`packages/*`） |
| 前端 | React 19 + TypeScript 6.0.x + Vite；Zustand；无 Tailwind / shadcn/ui / dnd-kit |
| 桌面 | Tauri 2.13 + Rust；已接入 `tauri-plugin-dialog`、`tauri-plugin-fs`；Debug 构建可产出 exe（GUI 冒烟未执行） |
| 媒体 | **本机无 ffmpeg / ffprobe**；当前预览用 HTMLMediaElement + Canvas2D；导出为浏览器 MediaRecorder → WebM |
| AI | 完全没有本地 AI 代码、模型、推理库与模型中心 |
| 质量门禁 | `format` / `lint` / `typecheck`（12 个目标）/ `test`（11 文件 99 用例）/ `build` 通过；桌面 Debug 构建通过 |

### 1.2 现有包与可复用度

| 包 | 内容 | 复用结论 |
| --- | --- | --- |
| `packages/core` | 工程模型 v1、整数微秒、Rational 帧率、校验、迁移骨架、命令 | **高**，作为新 `PROJECT_MODEL.md` 的迁移起点 |
| `packages/state` | Zustand store、历史事务合并、撤销/重做 | **高**，保留 Command 语义并扩展 |
| `packages/timeline` | 片段布局、裁剪/分割/吸附、片段命令 | **高**，扩展多轨、转场与关键帧 |
| `packages/renderer` | `CompositionFrame` 求值 + Canvas2D 绘制 | **中高**，扩展为统一 Timeline Evaluator / Compositor |
| `packages/runtime` | RuntimeAdapter 契约、Web 实现、媒体探测 | **中**，桌面实现需改为 Rust 后端 + ffprobe |
| `packages/export` | 导出状态机 + WebM 录制 | **中**，状态机保留；编码改为 FFmpeg 后端 |
| `packages/editor-panels` | 媒体库、预览、时间轴、检查器、导出、会话 | **高**，UI 迁移到 shadcn/Tailwind 时复用交互逻辑 |
| `packages/editor-basic` / `editor-pro` | 双模式布局 | **高**，保持"同会话、同文档、同命令" |
| `packages/editor-shell` | 外壳编排、快捷键、会话创建 | **高** |
| `packages/ui` | 通用组件 + 全局 CSS | **中**，按 ADR-02 渐进迁移 |

### 1.3 现有功能与目标差距（摘要）

已真实可用：双模式切换无损、统一文档 + 命令式撤销、媒体导入与真实元数据探测（HTMLMediaElement）、单视频轨/音频轨编辑、预览播放、工程保存/打开、草稿恢复、WebM 实时导出、桌面原生文件对话框。

与新技术书的主要差距：ffprobe 探测、缩略图/波形/代理、多轨与 PIP/文字/字幕、效果/转场/关键帧/蒙版/速度曲线、**FFmpeg MP4 导出**、**本地 AI 模型中心 + 人像分割 + 语音识别字幕**、模型下载校验、设置/缓存/模型目录、最近项目/备份/素材重定位、安装器与 Windows 实测、Tailwind/shadcn/dnd-kit。

---

## 2. 开发环境审查（实测）

| 项 | 实测值 | 对方案的影响 |
| --- | --- | --- |
| 操作系统 | Windows 10 专业教育版 10.0.19045 x64 | 满足最低目标；**无 Windows 11 实机**，Win11 验收需另测 |
| CPU | Intel Core i7-10750H，6 核 12 线程 | 本地 AI 以 CPU 为基线；Whisper small / MODNet 可评估 |
| 内存 | 31.8 GB | 可承载中等规模模型与 4K 代理流程 |
| GPU | Intel UHD Graphics（1 GB）+ NVIDIA Quadro P620（4 GB，驱动 32.0.15.7391） | DirectML **理论可用但未实测**；P620 为 Pascal，算力有限 |
| 磁盘 | E: 剩余 69.4 GB | 模型、缓存、代理文件需可配置目录与空间检查 |
| WebView2 | 已安装 126 / 137 两个版本 | 运行时可满足；**干净机器**策略见打包文档 |
| Node / pnpm | Node v24.17.0 / pnpm 12.29.0 | 与现有工程一致 |
| Rust | 默认 1.88.0；已装 1.92.0、1.94.0 | Tauri 2.13 需 ≥1.92；dialog/fs 插件需 ≥1.94；构建固定 1.94.0 |
| MSVC | Visual Studio 2022 生成工具（前序桌面构建成功） | 满足 Tauri 构建 |
| FFmpeg | **未安装** | 阶段 2 必须先落地固定版本 FFmpeg 与 ffprobe |
| 网络 | 可用（模型/依赖下载需用户主动触发） | 模型不随安装包全量分发 |

> 本阶段**没有**执行 AI 推理、DirectML、MP4 导出、安装器制作的实测；任何"支持/性能"结论均标注为"待测"。

---

## 3. 架构决策记录（ADR）

| ID | 决策 | 理由与约束 |
| --- | --- | --- |
| ADR-01 | 桌面端固定 Tauri 2 + Rust，不使用 Electron | 任务书要求；安装体积、内存、系统集成更优 |
| ADR-02 | 采用 Tailwind CSS + shadcn/ui + dnd-kit；**分阶段迁移**，不一次性重写现有面板 | 任务书技术栈优先项；现有 CSS 与交互已验证，渐进迁移降低回归风险 |
| ADR-03 | FFmpeg/ffprobe 作为桌面媒体核心，由 Rust 后端以参数数组调用，禁止 shell 拼接 | 防命令注入；可控编码器白名单；前后端只传受控任务描述 |
| ADR-04 | 预览与导出共享同一 Timeline Evaluator / Compositor 语义，导出用 FFmpeg 渲染图执行 | 避免"预览有效、导出失效"；预览可降质，导出不降质 |
| ADR-05 | 时间统一整数微秒（`Us`），帧率为 `Rational`（分子/分母） | 逐帧、剪辑点、关键帧、导出时间基一致 |
| ADR-06 | 所有文档修改走 Command，非破坏性编辑，不覆盖原始素材 | 撤销/重做、崩溃恢复、工程可迁移 |
| ADR-07 | 本地 AI 用 ONNX Runtime（Rust `ort`），CPU 默认、DirectML 作为实验性可选 EP | 任务书要求优先评估 ONNX Runtime；CPU 必须可用 |
| ADR-08 | 模型不默认进安装包；模型中心按需下载，SHA-256 校验，许可证先展示后安装 | 体积、许可证合规、离线可用 |
| ADR-09 | 工程格式显式版本号 + 迁移链；未知字段保留 | 升级不得导致旧工程无法打开 |
| ADR-10 | Tauri 采用最小权限：仅在用户选择的路径读写；AI/媒体后端不暴露任意命令执行 | 安全要求与用户数据保护 |
| ADR-11 | 暂不引入 Turborepo | 当前 11 个包、单应用，pnpm 递归脚本足够；出现多应用/构建瓶颈再评估 |
| ADR-12 | 代码签名暂不做（未签名交付），安装说明中明确 SmartScreen 提示 | 与既有决策一致；签名证书属后续事项 |
| ADR-13 | 未签名/未在 Windows 11 实测前，不得宣称"Windows 验收通过" | 任务书原则 9/10 |

---

## 4. 进程与模块架构

### 4.1 进程模型

```text
┌──────────────────────────── WebView2（React UI） ────────────────────────────┐
│ editor-basic / editor-pro（布局）  editor-panels（面板与会话）                 │
│ state（Zustand + 历史）  timeline / renderer（纯逻辑）  ui（组件）              │
│            │ Tauri IPC（命令 + 事件/Channel 进度）                            │
│            ▼                                                                  │
│ Rust 后端（src-tauri）                                                        │
│  ├─ project-service：工程读写、备份、最近项目、迁移                           │
│  ├─ media-service：ffprobe 探测、缩略图、波形、代理、转码                     │
│  ├─ export-service：FFmpeg 渲染图构建、进度、取消、错误映射                   │
│  ├─ ai-service：模型中心、下载/校验/安装、分割、ASR、任务取消                 │
│  └─ settings/log-service：目录、设置、脱敏日志                                │
│            │ 子进程（受控参数数组）                                           │
│            ▼                                                                  │
│  resources/bin/ffmpeg.exe、ffprobe.exe（LGPL 固定版本）                       │
└───────────────────────────────────────────────────────────────────────────────┘
```

规则：

1. 前端**不得**直接拼 shell、不得直接调用 ffmpeg；只调用后端命令。
2. 后端**不得**理解 UI 状态（选中、缩放），只接受完整任务描述与文档快照。
3. 进度/取消通过 Tauri Channel/事件回传，状态机在前端展示；后端异常必须映射为可读错误码。
4. 所有大文件路径由用户选择；后端校验路径存在性与可写性，不使用开发机绝对路径。

### 4.2 前端包边界（目标态）

| 层 | 包 | 职责 |
| --- | --- | --- |
| 模型 | `packages/core`（逐步演进为 `project`） | 文档类型、时间、校验、迁移、纯命令 |
| 领域 | `timeline`、`keyframes`、`masks`、`text-engine`、`effects`、`transitions`、`speed-ramp`、`audio` | 纯计算与命令，不依赖 DOM |
| 渲染 | `renderer`、`compositor` | Timeline Evaluator、合成描述、Canvas 预览 |
| 导出 | `export` | 导出任务、渲染图请求、进度状态机（编码在 Rust） |
| AI | `ai-core`、`ai-model-manager`、`ai-segmentation`、`ai-subtitles` | 任务编排、模型状态、结果导入；推理在 Rust |
| 状态 | `state` | store、历史、选择、播放头 |
| 运行时 | `runtime` | Web/Desktop 能力适配契约 |
| UI | `ui`、`editor-panels`、`editor-basic`、`editor-pro`、`editor-shell` | 组件、面板、布局、编排 |

> 新包按"出现真实代码且边界稳定"再创建；不为目录示例空建包。现有 `core` 不强行改名，避免破坏已提交代码与测试。

### 4.3 Rust 模块（目标态）

```text
apps/desktop/src-tauri/src/
  lib.rs                 # Builder、插件、命令注册
  error.rs               # 统一错误码 → 前端可读消息
  project/               # 工程 IO、备份、最近项目、迁移
  media/                 # ffprobe、缩略图、波形、代理
  export/                # 渲染图 → ffmpeg 参数、进度解析、取消
  ai/                    # 模型中心、下载、哈希、会话、分割、ASR
  settings/              # 设置、目录、日志
```

---

## 5. 预览与导出管线

### 5.1 统一语义

```text
ProjectDoc
  → Timeline Evaluator（时间线求值，Us → 帧/采样）
  → Keyframe Engine（属性插值）
  → Mask Engine（几何/渐变/AI 蒙版）
  → Compositor（图层顺序、变换、透明度、混合）
  → Renderer（Canvas2D 预览 / FFmpeg 渲染图导出）
  → Audio Engine（混音、增益、淡入淡出、变速策略）
```

- 求值输入：`doc + timeUs`；输出：`CompositionFrame`（图层、音频、蒙版、文字）。
- 预览：Canvas2D（首版）→ WebGL/WebGPU（性能不足时按阶段引入）；允许降分辨率/降帧率。
- 导出：把同一 `CompositionFrame` 语义编译为 FFmpeg 渲染图（`filter_complex` / 预渲染 alpha 素材），帧率与时间基由工程设置决定；**导出不允许降质**。

### 5.2 导出管线（阶段 2/3）

1. 前端校验时间线并生成 `ExportJob`（预设、时间范围、输出路径）。
2. Rust 构建 ffmpeg 参数：输入（视频/音频/图片）、trim/atrim、setpts/asetpts、scale/pad、overlay、drawtext、eq/gblur、fade、amix、volume、afade、字幕烧录等。
3. 编码器选择：`h264_mf` / `nvenc` / `amf` / `qsv` / `libopenh264`（按实际支持与许可证），不可用自动回退；不使用 libx264（GPL）。
4. 进度：`-progress pipe:1` 解析 `out_time_us`；总时长来自求值结果；取消时终止进程并清理半成品。
5. 完成后：ffprobe 校验分辨率/帧率/时长/音轨，写入任务结果与日志（不含素材内容）。
6. 失败：返回错误码（编码器不可用、磁盘不足、路径不可写、素材缺失、参数不支持），UI 展示可读原因。

### 5.3 AI 结果进入管线

- 分割：逐帧/抽帧推理 → 蒙版位图序列或 alpha 视频（缓存）→ 作为 Mask/Clip 输入参与合成；必须做时间域平滑（前后帧融合、阈值/边缘羽化）以降低闪烁。
- 字幕：FFmpeg 抽取 16 kHz 单声道 WAV → 本地 ASR → 带起止时间的分段 → 生成 Subtitle 实体与字幕片段 → 可人工校对 → SRT 导出。
- 所有 AI 产物写入工程引用或缓存目录，不修改原始素材；任务失败不得破坏工程。

### 5.4 一致性保障

- 求值与渲染分层，预览/导出共用一个 `CompositionFrame` 测试夹具。
- 建立"同一时刻预览帧 vs 导出帧"的抽样对比（像素/结构相似度阈值），阶段 2 起纳入测试计划。
- 关键帧、速度、蒙版、转场、文字必须在导出测试中用真实 MP4 断言（ffprobe + 抽帧）。

---

## 6. 工程数据、目录与恢复

| 数据 | 位置 | 规则 |
| --- | --- | --- |
| 工程文件 | 用户选择，`.vsproj`（JSON，UTF-8，带 `schemaVersion`） | 不覆盖原始素材；保存前写临时文件再原子替换 |
| 自动保存/崩溃恢复 | `%LocalAppData%\VideoStudio\recovery` | 去抖写入；启动提示恢复，不静默覆盖 |
| 备份 | 同工程目录或 `%LocalAppData%\VideoStudio\backup` | 保留最近 N 份，可配置 |
| 缓存/代理/缩略图/波形 | `%LocalAppData%\VideoStudio\cache`（可配置） | 可清理，不删除工程与模型 |
| AI 模型 | 用户可配置的模型目录（默认 `%LocalAppData%\VideoStudio\models`） | 下载→校验→安装→登记元数据 |
| 设置/日志 | `%AppData%\VideoStudio` / `%LocalAppData%\VideoStudio\logs` | 日志脱敏，不含素材内容 |
| 最近项目 | 设置文件中的路径列表 | 路径失效时提示重新定位 |

路径兼容：中文、空格、括号、长路径、外接盘；所有路径用 UTF-8/宽字符 API 处理；缺失素材提供重定位与批量修复。

---

## 7. 安全与权限

1. Tauri capabilities 最小化：仅启用必需插件与命令；文件读写限制在用户选择路径与受控目录。
2. 不提供通用 shell 执行能力；FFmpeg 由 Rust 以固定可执行文件 + 参数数组调用；参数来自白名单模板，禁止把用户字符串拼进命令行。
3. 下载仅 HTTPS，固定域名/版本，SHA-256 校验；下载前展示来源、版本、许可证、大小、硬件要求。
4. 模型安装前展示许可证并要求确认；不静默安装。
5. 日志不记录素材内容、字幕全文或用户隐私路径（必要时仅记录文件名哈希）。
6. 卸载默认保留用户工程、素材、模型、设置与导出文件。

---

## 8. 测试策略（阶段 0 设计，未执行）

| 层 | 方式 | 覆盖 |
| --- | --- | --- |
| 纯逻辑 | Vitest | 时间/帧率、命令可逆、求值、关键帧、蒙版、转场、字幕时间 |
| 组件 | Testing Library + jsdom | 双模式无损、面板交互、错误提示、快捷键 |
| Rust | `cargo test` | 路径处理、参数构建、进度解析、哈希校验、错误映射 |
| 集成 | 真实素材 + ffprobe/ffmpeg | 导入、缩略图、波形、代理、MP4 导出、预览/导出一致性 |
| E2E | Playwright（WebView 或 Web 开发壳） | 新建→导入→剪辑→保存→重开→导出 |
| 人工 | Windows 10/11 | 安装/升级/卸载、中文/空格路径、离线、AI 断网、硬件编码回退 |

性能预算（阶段 5 验收口径，先记录为待实测目标）：1080p30 预览 ≥24 fps（代理可降质）；10 分钟 1080p 工程导出可完成且进度真实；AI 分割与 ASR 在 CPU 上有可接受吞吐（具体阈值阶段 3 实测后定）。

---

## 9. 阶段 0 结论

1. 现有仓库可作为基础继续演进：文档模型、命令、双壳、媒体导入、时间轴与桌面壳已具备，不需要推倒重来。
2. 需要补齐的核心是：FFmpeg/ffprobe 后端、多轨与专业编辑能力、统一导出渲染图、AI 模型中心与两类本地 AI、安装器与 Windows 实测。
3. 建议在阶段 1 先完成 UI 技术栈落地（Tailwind/shadcn/dnd-kit）与工程模型 v2 迁移，再进入阶段 2 媒体主流程。
4. 本阶段**未进行**任何大规模编码、AI 推理、MP4 导出或安装器制作；结论均基于仓库检查、环境实测与公开资料。

### 待用户确认事项

1. 是否同意本架构（尤其 ADR-02 渐进迁移 UI、ADR-07 CPU 优先/DirectML 实验性、ADR-08 模型按需下载）。
2. 是否同意阶段 1 先做 UI 技术栈迁移 + 工程模型 v2（会带来一次较大重构，但为后续阶段降低返工）。
3. 现有未提交的阶段 2 第一步改动如何处理：提交、保留待整合，还是按新阶段计划重排。
4. 本地 AI 默认模型组合是否按 `AI_MODEL_SELECTION.md` 的建议执行（MODNet + Whisper small 为第一版默认）。
