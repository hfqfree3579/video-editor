# VideoStudio 架构设计（阶段 0）

- 文档版本：v1.1
- 阶段：阶段 0（现状审查与正式架构设计）
- 依据：`VideoStudio_正式开发任务书_TRAE执行版_V1.0.txt`（正式开发基线，VS-PROD-DEV-001）；`VideoStudio_TREA_项目设计任务书.txt` V1.0（早期版本，已被正式基线覆盖）
- 适用对象：后续阶段 1~6 的开发、验收与代码评审

---

## 1. 文档定位

本文档是 VideoStudio 的架构基线，回答四个问题：

1. 当前工作区与环境是什么状态，哪些部分可以复用，存在哪些技术债。
2. 采用什么技术栈、目录结构、模块边界和依赖方向。
3. Basic / Pro 双模式、统一工程模型、命令系统、渲染与导出如何共用一套核心。
4. 各阶段的交付出口标准与待确认事项。

文档分工：

| 文档 | 内容 |
| --- | --- |
| `product-requirements.md` | 产品定位、V1 纳入/不纳入范围、验收口径、快捷键与非功能要求 |
| `architecture.md`（本文） | 现状审查、技术决策与替代方案、目录与模块边界、双模式、状态与命令、阶段出口 |
| `project-format.md` | 工程文件字段级规范、校验规则、迁移、自动保存与恢复 |
| `rendering.md` | 求值契约、坐标与变换、预览管线、导出管线、一致性保障 |
| `feature-roadmap.md` | V1~V4 功能拆解、模块归属、测试类型、状态勾选 |
| `testing.md` | 测试分层、必测点、导出断言、手工冒烟、CI 命令 |
| `release-and-packaging.md` | Windows 构建路径、FFmpeg 分发、签名、安装卸载、发布检查清单 |
| `risks-and-licenses.md` | 风险登记册、许可证清单与检查项 |

---

## 2. 阶段 0 现状审查

### 2.1 工作区盘点

| 项目 | 现状 | 结论 |
| --- | --- | --- |
| 工作目录 | `e:\视频剪切工具` | 非 ASCII（中文）路径，工程需保证全链路 UTF-8 路径兼容 |
| 已有代码 | 无。目录内仅 `VideoStudio_TREA_项目设计任务书.txt` | 属全新项目，无历史代码可复用，也无历史技术债 |
| 已有版本库 | 未初始化 Git | 需要在阶段 1 前建立版本控制（见待确认事项） |
| 既有依赖 | 无 `package.json` / 无锁文件 | 依赖可自由选型，但必须在阶段 1 锁定版本并记录许可证 |
| 既有文档 | 仅任务书 | 本阶段补齐 6 份设计文档 |

**可复用部分**：无既有实现，因此不存在“保留现有实现”的约束冲突；任务是“从零建立正确架构”。
**技术债**：无历史技术债，但存在两类“先天约束”需要在架构层规避：

1. 空仓库容易演化成“所有逻辑堆在一个 React 组件里”的原型，必须在阶段 1 就用包边界与命令系统约束住。
2. Web 与 Desktop 的媒体能力差异大（编码器、文件系统、进程），必须在第一行代码就引入运行时适配器，否则后期拆分成本极高。

### 2.2 环境与工具链实测

| 工具 | 实测结果 | 影响与处置 |
| --- | --- | --- |
| Node.js | v24.17.0 | 满足 Vite 7 / React 19 要求 |
| npm | 11.13.0 | 仅用于兜底，不作为包管理器 |
| pnpm | 未安装本体；`corepack pnpm --version` 可用（corepack 下载 pnpm 12.29.0）；`corepack enable` 因无管理员权限失败（EPERM） | `packageManager` 固定版本；根脚本统一写成 `corepack pnpm …`，Node ≥ 16.13 即可复现，无需全局安装 |
| Rust | rustc 1.88.0 / cargo 1.88.0（`x86_64-pc-windows-msvc`） | 可本地构建 Tauri 2 Windows 产物 |
| MSVC | Visual Studio 生成工具 2022 17.14.7（含 VC Tools x86/x64） | Tauri 的 MSVC 链接需求已满足 |
| Windows SDK | 10.0.26100.0 | 满足 Tauri / WiX / NSIS 构建 |
| WebView2 Runtime | 已安装（126.x / 137.x） | 桌面端可运行；打包时仍需声明 WebView2 安装前提 |
| FFmpeg | **未安装**（PATH 中无 ffmpeg/ffprobe） | 阶段 2 需引入 FFmpeg；方案：随应用分发固定版本二进制并在仓库外登记校验和（见 `risks-and-licenses.md` R-02） |
| Git | 2.55.0 | 可用于版本管理 |
| 系统 | Windows / Asia/Shanghai | Windows 为本阶段主验收平台 |

**结论**：本地具备构建 Windows 桌面产物的完整链路（Rust MSVC + Windows SDK + WebView2），不依赖“只能靠 CI 出 EXE”的退路；唯一缺口是 FFmpeg 二进制与包管理器安装。

---

## 3. 架构决策记录（ADR）

### ADR-001 包管理：pnpm workspace，暂不引入 Turborepo

- 决策：使用 pnpm workspace 管理 monorepo，`packageManager` 固定 pnpm 版本；阶段 1~2 不引入 Turborepo。
- 理由：当前包数量 < 10，构建总时长可控；Turborepo 的远程缓存与任务编排收益在包数量与流水线复杂化之后才明显，提前引入只会增加配置面。
- 影响：根目录提供 `build / test / typecheck / lint` 聚合脚本；当 CI 构建时间成为瓶颈时再引入 `turbo.json`，届时包结构无需改动。

### ADR-002 分层：核心模型与 UI 严格分离，依赖单向

- 决策：`core → timeline → media/renderer/export → state → ui → apps`，箭头方向只允许“上层依赖下层”，下层不得 import React 或任何 DOM API。
- 理由：任务书要求“核心逻辑与 UI 分离”“不允许业务逻辑堆在 React 组件中”，且导出需要与 UI 完全解耦才能在 Node/测试/桌面进程复用。
- 影响：`packages/core`、`packages/timeline`、`packages/renderer` 的源码必须可在无 DOM 的测试环境（node）中运行。

### ADR-003 时间体系：整数微秒 + 有理数帧率

- 决策：时间线时间、素材时间、导出时间全部用整数微秒（`number`，安全整数范围内）表达；帧率用 `{ num, den }` 有理数表达。
- 理由：浮点秒在 29.97/23.976 帧率下累积误差会导致音画不同步、导出帧数偏差；微秒精度足以覆盖 23.976/29.97/59.94 等非整数帧率，且转换规则可写死并单测。
- 影响：所有对外 API 使用 `Us`（微秒整型）与 `Rational`；UI 层允许显示为秒/时间码，但不参与计算。

### ADR-004 工程真值：`.vsproj` JSON 文件为主，数据库只做索引与缓存

- 决策：工程内容的唯一真值是版本化的 JSON 工程文件；桌面端 SQLite 仅存“最近项目索引、素材探测缓存、自动保存草稿元信息”，Web 端 IndexedDB 存同样的索引与草稿。
- 理由：任务书要求工程文件可迁移、不得内嵌大视频；若把真值放进 SQLite，会造成“换机器/换端丢失工程”和迁移困难。
- 影响：所有持久化通道都必须能重建索引；删除索引库不影响工程打开。

### ADR-005 编辑操作：纯函数命令 + 事务组

- 决策：每个编辑动作表达为 `Command`（`apply` / `revert` 对不可变文档执行），由命令栈负责撤销重做；连续拖拽按 `groupId` 合并为一次撤销。
- 理由：Basic/Pro 必须写入同一模型（任务书三-C），命令系统是最小公共面；不可变文档 + 纯函数便于单测与“预览/导出一致性”验证。
- 影响：UI 不允许直接修改 `ProjectDoc`；React 组件只 dispatch。

### ADR-006 双模式：同一 store，两套外壳，UI 状态与文档状态分离

- 决策：`EditorState = { doc, ui }`；`ui.mode` 只影响渲染哪套外壳（Basic/Pro），模式切换不产生文档变更，也不重置选中片段/播放位置/缩放。
- 理由：任务书明确“模式切换只改变界面与交互，不得丢失状态”。
- 影响：所有面板组件接受 props/回调而非直接读 store，保证两套外壳可复用同一面板实现。

### ADR-007 预览渲染：Canvas 2D 优先，RendererAdapter 可替换；导出不复用预览渲染器

- 决策：V1 预览使用 Canvas 2D 合成器（覆盖 PIP、变换、透明度、文字）；预留 WebGL/WebGPU 适配器；导出走 FFmpeg 滤镜图（桌面）或 WebCodecs（Web），与预览共享“评估结果”而非共享绘制代码。
- 理由：Canvas 2D 在 WebView2 与浏览器中行为一致、可测试；把预览绘制当作导出实现会在分辨率/色彩/滤镜上产生不可控偏差。
- 影响：必须引入 `CompositionFrame` 这一中间表示，作为“评估 → 消费”的唯一契约，并配套一致性测试。

### ADR-008 导出：桌面 FFmpeg 子进程（LGPL 构建），Web 端明确能力边界

- 决策：桌面端导出由 Rust 启动 FFmpeg 子进程，进度通过 `-progress pipe:1` 解析后以事件推送；Web 端优先 WebCodecs + MP4 封装，缺失时降级 MediaRecorder（WebM）并在 UI 明示能力边界。
- 理由：浏览器无法保证 H.264 编码可用；FFmpeg.wasm 受内存与性能限制，不作为统一方案（任务书明确要求）。
- 影响：FFmpeg 构建变体（LGPL/GPL）必须在阶段 3 前定案，关系到编码器选择与分发义务（见 `risks-and-licenses.md` R-01）。

### ADR-009 运行时：RuntimeAdapter 隔离 Web / Desktop 能力

- 决策：文件对话框、文件读写、媒体探测、缩略图/波形生成、导出、日志落盘全部经 `RuntimeAdapter` 接口；`apps/web` 注入 Web 实现，`apps/desktop` 注入 Tauri 实现。
- 理由：同一套编辑核心要跑两端，若在核心层直接调用 `window.__TAURI__` 或 `fetch`，会导致核心不可测、双端行为分叉。
- 影响：核心包禁止出现 `window`/`document` 之外的平台特判；桌面能力缺失时必须返回可解释错误，不得静默降级。

### ADR-010 依赖与许可证治理

- 决策：锁定依赖版本（lockfile 入库）；新增依赖需登记 `docs` 内许可证清单；禁止 GPL 类前端依赖；FFmpeg 与编解码器单独记录分发条件。
- 理由：任务书要求“锁定依赖版本并记录许可证”，且视频编解码是许可证高风险区。
- 影响：阶段 3 打包时须输出依赖与许可证清单作为交付物。

### 3.1 关键决策的替代方案与不采用原因

| 决策 | 主要替代方案 | 不采用原因 |
| --- | --- | --- |
| ADR-001 pnpm workspace，不引入 Turborepo | npm/yarn workspaces；Turborepo；Nx | npm 对 workspace 依赖提升与磁盘占用控制较弱；Turborepo/Nx 在 <10 包时收益低于配置成本，后续可按需引入 |
| ADR-002 分层依赖单向 | 单体 `src/` 目录 + 目录约定 | 约定无法阻止循环依赖，核心会被 UI 依赖污染，导出与测试无法脱离 React |
| ADR-003 整数微秒 + 有理数帧率 | 浮点秒；帧号为主键；有理数秒（BigInt 分数） | 浮点秒累积误差；纯帧号难以表达音频采样与变速；BigInt 分数实现复杂且性能不利 |
| ADR-004 工程文件为真值 | 全部存 SQLite；内嵌媒体到工程包 | SQLite 不便迁移与协作；内嵌媒体导致工程体积巨大，违背任务书要求 |
| ADR-005 纯函数命令 + 事务组 | 快照式全量撤销（存整份 doc）；mutation + 中间件拦截 | 全量快照内存代价高；mutation 难以保证可逆与可测 |
| ADR-006 同一 store + 两套外壳 | 两套独立应用/路由；条件渲染混杂 | 独立应用会导致数据模型分叉，违背“切换不丢状态” |
| ADR-007 Canvas2D 预览 + 独立导出链 | 预览即导出（把预览绘制录屏）；直接上 WebGL | 预览录屏会丢质量与音轨；WebGL 首版复杂度高且不影响正确性 |
| ADR-008 桌面 FFmpeg 子进程 + Web 能力检测降级 | 全平台 FFmpeg.wasm；服务端渲染 | wasm 受内存/性能限制；服务端引入成本、隐私与部署负担 |
| ADR-009 RuntimeAdapter | 核心层直接判断平台 | 平台判断散落各处，核心不可测，双端行为易分叉 |
| ADR-010 依赖与许可证治理 | 不锁定版本、不登记许可 | 版本漂移与许可风险在交付阶段不可控 |

---

## 4. 目录结构与依赖关系

```text
videostudio/
  apps/
    web/                 # Vite + React，浏览器运行
    desktop/             # Tauri 2 外壳（src-tauri: Rust）
  packages/
    core/                # 工程模型、时间/帧率、ID、校验、迁移
    timeline/            # 时间轴引擎：片段布局、分割/裁剪/移动、吸附
    state/               # Zustand store、命令栈、选择态、播放态
    media/              # 素材导入、探测结果模型、缩略图/波形调度
    renderer/            # CompositionFrame 评估 + Canvas2D 预览适配器
    export/              # 导出任务模型、滤镜图构建、进度/取消协议
    ui/                  # 无业务状态的通用组件（面板、按钮、数值输入）
    editor-basic/        # Basic 外壳
    editor-pro/          # Pro 外壳
  services/
    api/                 # 预留：Web 端受控服务端导出（V1 不实现）
  docs/
  package.json
  pnpm-workspace.yaml
  tsconfig.base.json
```

阶段 0 已落地的包：`core`、`state`、`apps/web`。其余包在阶段 1/2 按上文边界创建，避免“先建空目录再填空”的伪结构。

依赖方向（禁止反向依赖）：

```text
apps/web ─┬─> editor-basic ─┐
apps/desktop ┘  editor-pro  ─┴─> ui ─> state ─> timeline ─> core
                                    state ─> renderer ─> core
                                    state ─> media ─> core
                                    state ─> export ─> core/timeline
```

规则：

- `core` 零依赖（仅标准库），可被任意环境引用。
- `timeline`、`renderer`、`export` 不得依赖 `state`、`ui`、React。
- `state` 可依赖 `core/timeline/media/renderer/export` 的类型与纯函数，不得依赖 UI 组件。
- `editor-basic` / `editor-pro` 只负责布局与交互编排，不持有工程数据副本。

### 4.1 与任务书建议目录的差异说明

任务书（VS-PROD-DEV-001 2.4）给出了更细的包列表。本架构做了合并，理由如下：

| 任务书建议 | 本项目结构 | 调整理由 |
| --- | --- | --- |
| `editor-core` + `project` + `commands` | `packages/core` | 三者共享同一套模型类型与纯函数，拆开会产生大量跨包类型搬运；命令与模型同源才能保证 `apply/revert` 类型安全 |
| `keyframes` / `animation` | 先并入 `core`（数据结构）与 `renderer`（求值），V2 拆出 `packages/keyframes` | V1 无关键帧功能，提前建空包属于伪结构 |
| `masks` / `segmentation` / `transitions` / `speed-ramp` / `effects` | V2/V3 时新建对应包 | 同上，按功能落地节奏建包 |
| `audio` / `text-engine` | 先并入 `renderer` 与 `media`，V2 视复杂度拆分 | V1 音频仅音量与淡入淡出、文字仅基础标题，独立包带来的边界收益不足以抵消开销 |
| `compositor` | `renderer` 内的求值层 + 渲染适配器 | 合成语义（求值）与绘制实现必须成对演进，拆两个包会诱发语义漂移 |
| `editor-shell` | `apps/web` 与 `apps/desktop/src` 承载外壳，`editor-basic`/`editor-pro` 承载两套布局 | 外壳与运行时强相关，放在应用层更直接 |
| `utils` | 暂不建，工具函数就近放置 | 通用 `utils` 包容易变成垃圾抽屉 |
| `docs/risks-and-licenses.md`、`docs/release-and-packaging.md` | 已按正式基线创建 | 与任务书一致 |

原则：**包按“有真实代码且边界稳定”建立**，不为对齐目录图而创建空包；每次拆分在阶段报告中记录理由。

---

## 5. 核心模块职责与接口

| 模块 | 职责 | 不允许做的事 |
| --- | --- | --- |
| `core` | 模型定义、时间/帧率换算、ID、schema 校验、迁移 | 读写文件、访问 DOM、发请求 |
| `timeline` | 轨道内片段布局校验、重叠处理、分割/裁剪/移动计算、吸附候选 | 修改 store、渲染 |
| `media` | 导入流程、探测结果归一化、缺失素材判定、代理/缩略图任务编排 | 直接调用 FFmpeg 二进制（经 RuntimeAdapter） |
| `renderer` | 在指定时间评估 `CompositionFrame`、Canvas2D 绘制、缓存 | 编码、写文件 |
| `export` | 导出参数校验、滤镜图构建、任务状态机 | 弹 UI、写全局状态 |
| `state` | 文档 + UI 状态、命令栈、选择/播放/缩放、自动保存调度 | 直接操作 DOM、含视觉样式 |
| `ui` | 纯展示组件与基础控件 | 业务计算、调用 RuntimeAdapter |
| `editor-*` | 布局、快捷键绑定、面板编排 | 持有工程数据副本、绕开命令系统改文档 |

### 5.1 关键接口（契约，阶段 1 落地）

```ts
// 运行时能力适配：Web 与 Desktop 的唯一差异入口
export interface RuntimeAdapter {
  readonly kind: 'web' | 'desktop';
  openProjectFile(): Promise<{ path: string; content: string } | null>;
  saveProjectFile(path: string | null, content: string, suggestedName: string): Promise<string>;
  pickMediaFiles(): Promise<PickedMedia[]>;
  probeMedia(asset: MediaAsset): Promise<MediaProbeResult>;
  resolveMediaUrl(asset: MediaAsset): Promise<string>;   // blob: / asset: / file://
  exportProject(request: ExportRequest): Promise<ExportHandle>;
  log(entry: LogEntry): void;
}

// 预览渲染适配器：Canvas2D 为首个实现，可替换为 WebGL/WebGPU
export interface RendererAdapter {
  readonly id: 'canvas2d' | 'webgl' | 'webgpu';
  init(canvas: HTMLCanvasElement): Promise<void>;
  renderFrame(frame: CompositionFrame): void;
  resize(width: number, height: number, dpr: number): void;
  dispose(): void;
}

// 导出句柄：进度、取消、错误必须真实
export interface ExportHandle {
  readonly jobId: string;
  onProgress(cb: (p: ExportProgress) => void): () => void;
  cancel(): Promise<void>;
  readonly done: Promise<ExportResult>;
}
```

`CompositionFrame`（评估输出，预览与导出共同消费）定义见 `rendering.md` 第 4 节。

---

## 6. 统一工程模型（概要）

字段级定义见 `project-format.md`，此处仅固定四条不可动原则：

1. **时间**：所有时间字段为整数微秒 `Us`；帧率为 `Rational`；不出现浮点秒字段。
2. **引用**：片段只引用 `assetId`，不内嵌素材内容；素材以“路径或 URI + 探测元数据”表达。
3. **版本**：工程文件含 `schemaVersion`，迁移函数注册表在 `core` 内，迁移必须可单测。
4. **规范化坐标**：变换参数以画布归一化坐标（0~1）表达，与分辨率解耦，保证换导出分辨率不变形。

工程模型包含：`Project`、`MediaAsset`、`Track`、`Clip`、`Layer`（V2 起）、`Effect/Transition/Mask/Keyframe`（V2 起）、`ExportPreset`。

---

## 7. Basic / Pro 双模式方案

| 维度 | Basic Mode | Pro Mode | 共用部分 |
| --- | --- | --- | --- |
| 布局 | 左媒体 / 中预览 / 右简化属性 / 底简化时间轴 | 顶部工具栏 / 左资源面板 / 中预览 / 右检查器 / 底多轨时间轴 | 预览组件、时间轴内核、面板数据源、命令 |
| 参数暴露 | 只展示高频参数，其余收起 | 全量参数 + 关键帧 | 同一 `ui` 状态（展开态单独记忆） |
| 交互 | 大按钮、一步操作、吸附默认开启 | 细粒度拖拽、快捷键、多选 | 同一命令实现、同一快捷键表 |
| 状态 | `ui.mode = 'basic'` | `ui.mode = 'pro'` | `doc` 完全相同 |

切换规则（阶段 1 必须用测试守住）：

- 切换只写入 `ui.mode`，`doc`、`ui.selection`、`ui.playheadUs`、`ui.zoom`、`ui.scrollUs` 全部保留。
- 两条模式路径对同一操作必须产生**逐字节相同**的文档结果（测试用同一 fixture 比对序列化结果）。
- 未在另一模式实现的操作不得隐藏数据：Basic 不提供关键帧编辑入口，但已存在关键帧的片段在 Basic 下仍按该参数播放。

---

## 8. 状态管理与命令系统

```ts
interface EditorState {
  doc: ProjectDoc;
  ui: { mode: 'basic' | 'pro'; selection: Selection; playheadUs: Us; zoom: number; scrollUs: Us; panels: ... };
  history: { undo: CommandRecord[]; redo: CommandRecord[] };
  dispatch(cmd: Command, opts?: { groupId?: string; coalesce?: boolean }): void;
  undo(): void;
  redo(): void;
}
```

- 命令必须提供 `apply(doc)` 与 `revert(doc)`，禁止在命令内部读 store。
- 拖拽类命令带 `groupId`：同一组在 600ms 窗口内合并为**一条**历史记录，撤销时按逆序逐条回滚（不是只回滚首条）。
- 撤销栈上限按条目数 + 估算字节数双重限制（默认 200 条 / 64MB），超出丢弃最旧记录。
- 所有自动保存、导出前置校验读取的是同一份 `doc`，不允许 UI 侧拼接“即将保存的数据”。

---

## 9. 存储、自动保存与恢复

| 通道 | 内容 | 位置 |
| --- | --- | --- |
| 工程文件 | 完整 `ProjectDoc` JSON（`.vsproj`） | 用户选择位置；素材路径优先相对化 |
| 自动保存草稿 | 同一份 JSON 快照 + 时间戳 | Desktop：应用数据目录；Web：IndexedDB |
| 索引库 | 最近项目、素材探测缓存、草稿元信息 | Desktop：SQLite；Web：IndexedDB |
| 日志 | 结构化 JSONL，按天切分，含轮转上限 | Desktop：应用数据目录；Web：内存环形缓冲 |

崩溃恢复：启动时若发现“草稿新于工程文件修改时间”且存在未正常关闭标记，则提示恢复，恢复动作创建副本而不是直接覆盖工程文件。

---

## 10. 预览与导出流水线

```text
命令系统 → ProjectDoc → TimelineEvaluator(时间 t) → CompositionFrame
                                        ├─> CanvasRenderer（预览）
                                        └─> FilterGraphBuilder → FFmpeg（导出）
                                                              └─> WebCodecs（Web 导出）
```

- `TimelineEvaluator` 是纯函数：`evaluate(doc, timeUs) → CompositionFrame`，可单测、可回放。
- 预览与导出消费同一 `CompositionFrame`，一致性通过“同帧导出截图与预览像素抽样比对”守门（见 `testing.md` 第 4 节）。

---

## 11. 错误处理、日志与可观测性

- 分层错误类型：`ValidationError`（用户可修正）、`CapabilityError`（当前运行时不支持，需明示边界）、`RuntimeError`（I/O、进程、解码失败）。
- UI 必须区分“可重试”“需用户操作”“不支持”，禁止把三类错误都显示为“导出失败”。
- 日志字段：`ts, level, scope, action, projectId, durationMs, errorCode, message`；日志不得写入用户素材绝对路径以外的隐私内容，导出日志需支持用户清理。
- 异步任务统一具备：进度、取消、清理钩子；导出与探测任务在取消后必须释放子进程与文件句柄。

---

## 12. 阶段出口标准（架构约束的落地检查点）

| 阶段 | 出口标准（除任务书要求外） |
| --- | --- |
| 1 | `core/timeline/state` 有单测；Basic/Pro 切换无损的自动化测试通过；`typecheck + lint + test + build` 全绿；Web 与桌面均可启动 |
| 2 | V1 每条功能有真实逻辑与测试；导出产物经 ffprobe 断言校验；“预览/导出”一致性抽样通过 |
| 3 | Windows 产物实际启动并完成导入-编辑-保存-导出冒烟；构建日志、文件清单、哈希、安装说明齐备 |
| 4 | 关键帧/蒙版/变速在预览与导出中参数一致，各有独立测试 |
| 5 | 模型来源、许可、体积、下载方式、设备要求、降级策略全部文档化 |
| 6 | 仅在设计批准后立项，不得反向影响 V1 架构 |

---

## 13. 非目标与边界（阶段 0~3 明确不做）

- 不做云同步、账号、协作、插件市场（V4，需单独立项）。
- 不做 AI 抠像/字幕/配音（V3）。
- 不做多人实时协同的数据结构预留。
- 不在 V1 实现代理文件自动转码（接口预留，功能后置）。
- 不为 Web 端承诺“任意码率任意长度的 MP4 导出”，只承诺经实测的能力边界。

---

## 14. 待用户确认事项

1. **FFmpeg 分发形态**（影响许可证与编码器）：推荐 LGPL 构建 + `libopenh264`/硬件编码器；若选择 GPL 构建（含 x264），整个分发物需按 GPL 义务处理。
2. **Windows 安装器主格式**：NSIS（体积小、可选安装路径）还是 MSI（企业分发、静默安装）；两者都构建会增加验收工作量。
3. **代码签名**：是否有证书；无证书时交付物为未签名，需在文档中说明 SmartScreen 提示。
4. **版本控制**：是否允许在阶段 1 开始时 `git init` 并提交初始骨架（当前工作区无 Git 仓库）。
5. **包管理器**：确认继续使用 corepack 固定 pnpm（本机 `corepack enable` 无权限，脚本以 `corepack pnpm` 调用）。
6. **界面文案语言**：V1 文案先中文，i18n 留待后续。
7. **Web 端导出边界**：是否接受 V1“WebCodecs 可用时为 MP4、否则 WebM 降级”并在 UI 明示。
8. **V1 范围确认**：确认 `product-requirements.md` 第 2/3 节的纳入与不纳入清单，作为阶段 2 验收唯一依据。
