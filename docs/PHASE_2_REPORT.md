# VideoStudio Local 阶段 2 报告（FFmpeg/ffprobe、真实 MP4 与文字/字幕/转场/效果）

- 报告日期：2026-12-19（首版 2026-12-18；本轮按任务书复审并补齐波形 UI、预览控制、轨道控制、复制粘贴、素材重定位、擦除转场与效果排序）
- 对应任务书：《VideoStudio Local 正式开发任务书 TRAE 执行版 V1.0》阶段 2
- 本轮范围：在既有 FFmpeg/ffprobe 与 MP4 导出基础上，复审阶段 2 任务项并补齐缺失的编辑能力。
- 结论口径：新增能力均有前端单测或真实 FFmpeg 出片验证；**桌面 GUI 人工操作与预览/导出抽帧像素对比未执行**，不写"Windows 验收通过"。

---

## 1. 阶段名称

阶段 2：本地剪辑主流程（本轮交付 FFmpeg/ffprobe 与 MP4 导出核心）。

## 2. 阶段目标

1. 固定版本、可审计的 FFmpeg/ffprobe 本地媒体后端；
2. 桌面端真实 ffprobe 探测、真实帧缩略图、音频峰值；
3. 工程 → 受控渲染计划 → FFmpeg 参数数组的导出管线；
4. 真实 MP4（H.264 + AAC）导出，含硬件编码优先与软件回退；
5. 真实进度、取消、错误映射与导出后 ffprobe 校验；
6. 文字/字幕可编辑并真实进入预览与 MP4；
7. 字幕 SRT 导入导出；
8. 相邻片段淡入淡出转场；
9. 亮度/对比度/饱和度/色温/模糊效果进入预览与导出。

## 3. 新增文件清单

FFmpeg 二进制与清单：

- `apps/desktop/src-tauri/resources/bin/ffmpeg.exe`（n8.1.4 LGPL，Git 忽略）
- `apps/desktop/src-tauri/resources/bin/ffprobe.exe`（同上）
- `apps/desktop/src-tauri/resources/bin/FFMPEG_BUILD.json`：来源 URL、SHA-256、版本、许可证、编码器与验证命令。

Rust：

- `apps/desktop/src-tauri/src/media.rs`：探测、缩略图、波形、编码器探测、渲染计划结构、滤镜图构建、进程运行、进度、取消、导出结果校验、4 个单元测试。

前端：

- `packages/runtime/src/media.ts`：媒体与渲染计划契约。
- `packages/export/src/plan.ts`：工程 → 渲染计划（纯函数）。
- `packages/export/src/plan.test.ts`：渲染计划单元测试。
- `packages/core/src/subtitles.ts`：SRT 解析/序列化（纯函数，微秒时间基准）。
- `packages/core/src/subtitles.test.ts`：SRT 解析、错误块与往返测试。
- `docs/PHASE_2_REPORT.md`（本文件）。

## 4. 修改文件清单

- `apps/desktop/src-tauri/Cargo.toml`：新增 `base64 = "0.23"`（缩略图 data URL）。
- `apps/desktop/src-tauri/src/lib.rs`：注册 `media_*`、`export_mp4`、`export_cancel` 命令与 `ExportState`。
- `apps/desktop/src-tauri/tauri.conf.json`：`bundle.resources` 打包 ffmpeg/ffprobe/清单。
- `apps/desktop/src/desktop-runtime.ts`：ffprobe 导入、缩略图、波形、编码器、导出路径、MP4 导出与取消、SRT 保存对话框过滤器。
- `packages/runtime/src/types.ts`：`RuntimeCapabilities.ffmpeg`、`PickedMediaFile.probe`、媒体/导出方法。
- `packages/runtime/src/web.ts`：Web 端能力边界（返回 null / 抛可读错误）。
- `packages/runtime/src/index.ts`：导出媒体契约。
- `packages/export/src/job.ts`：`encoder` / `warning` / `outputBytes` 字段。
- `packages/export/src/index.ts`：导出渲染计划。
- `packages/export/package.json`：依赖 `@videostudio/runtime`。
- `packages/editor-panels/src/session.ts`：ffprobe 导入优先、缩略图缓存、桌面 MP4 导出分支、进度/取消/编码器/警告展示状态；新增文字/字幕片段、SRT 导入导出、转场添加删除。
- `packages/editor-panels/src/InspectorPanel.tsx`：文字/字幕样式、效果列表与参数、转场入口。
- `packages/editor-panels/src/TimelinePanel.tsx`：添加文字/字幕、SRT 导入导出、字幕片段样式与转场标记。
- `packages/editor-panels/src/ExportDialog.tsx`：真实编码器、文件大小、导出警告展示。
- `packages/editor-panels/src/MediaPanel.tsx`：真实缩略图。
- `packages/editor-panels/src/session.test.ts`、`packages/editor-shell/src/editor-shell.test.tsx`：适配新运行时契约并新增桌面导出、文字/字幕、SRT、转场测试。
- `packages/renderer/src/frame.ts`：字幕映射为文字层、转场透明度/擦除比例、效果传递、独奏口径。
- `packages/renderer/src/canvas2d.ts`：效果滤镜/色温近似、文字阴影、转场透明度、擦除裁剪。
- `packages/core/src/commands.ts`：新增 `relocateAssetCommand`（保留素材 ID，可撤销）。
- `packages/export/src/plan.ts`：擦除转场映射、效果顺序保留、隐藏音频轨口径修正。
- `packages/editor-panels/src/PreviewPanel.tsx`：停止、逐帧、音量、画质、适应窗口/实际尺寸。
- `packages/editor-panels/src/MediaPanel.tsx`：名称搜索、类型筛选、缺失素材重新定位。
- `packages/editor-panels/src/TimelinePanel.tsx`：波形绘制、轨道静音/独奏/隐藏/锁定、复制粘贴入口、锁定拦截。
- `packages/timeline/src/commands.ts`：批量添加片段、转场增删命令，`ClipPatch` 支持文字/字幕/颜色。
- `packages/ui/src/styles.css`：字幕片段、转场标记、效果编辑区、缩略图样式。
- `.gitignore`：忽略 FFmpeg 可执行文件。
- `pnpm-lock.yaml`：依赖更新。

## 5. 删除文件清单及原因

- 无。

## 6. 已真实完成的功能

1. **固定版本 FFmpeg/ffprobe**：从 BtbN FFmpeg-Builds 下载 `ffmpeg-n8.1-latest-win64-lgpl-8.1.zip`，版本 `n8.1.4-42-g989534991c-20261217`，SHA-256 `8CE4A12189D8594359A821EF83D9B405BB6E49E0D84DF2EAABE777B0B88697C7`；不含 libx264/libx265。
2. **ffprobe 真实探测**：`media_probe` 返回时长（微秒）、容器、视频编码/分辨率/帧率/旋转/像素格式、音频编码/采样率/声道/码率。
3. **真实缩略图**：`media_thumbnail` 用 ffmpeg 抽帧并返回 JPEG data URL，素材库展示。
4. **真实波形数据与 UI**：`media_waveform` 解码为 8 kHz 单声道 PCM 并计算峰值（0~1）；导入后异步拉取并在时间轴片段上绘制对称波形，长片段降采样到 160 点。
5. **编码器能力探测**：`media_encoders` 返回 h264_mf / libopenh264 / aac 可用性与 FFmpeg 版本。
6. **渲染计划**（TypeScript 纯函数）：按轨道 index、`layerOrder`、片段顺序生成视觉层与音频项；处理隐藏轨、静音轨、独奏、缺失素材、相对路径；文字/字幕生成 text 图层，效果、淡入淡出与擦除转场进入计划。
7. **FFmpeg 滤镜图**（Rust 构建参数数组）：
   - 多视频/图片/纯色/文字图层叠加（PIP），支持 contain/cover/fill、归一化裁切、旋转、透明度；
   - 片段入点/时长/倍速（`trim`/`setpts`）；
   - 文字用 `drawtext` + 临时文本文件，支持字体/字号/颜色/对齐/描边/背景/阴影/位置；
   - 效果按用户排序逐个进入滤镜链：`hue`（亮度/饱和度）、`curves`（对比度）、`colortemperature`、`gblur`（LGPL 构建不含 `eq`）；
   - 转场：淡入淡出用视频 `fade` / 音频 `afade`；擦除用 `geq` alpha 遮罩，按时间从左向右展开/收缩；
   - 音量、轨道增益、`adelay`、`atempo`、`amix`；
   - 无音频时生成 `anullsrc`。
8. **真实 MP4 导出**：H.264 + AAC，`-pix_fmt yuv420p`、`+faststart`；优先 `h264_mf`，失败自动回退 `libopenh264` 并在结果中返回实际编码器。
9. **真实进度与取消**：解析 `-progress pipe:1` 的 `out_time_us`；取消时终止子进程并删除半成品。
10. **导出后校验**：对输出文件执行 ffprobe，结果随 `ExportResult.verified` 返回；空文件判失败。
11. **桌面导入优先 ffprobe**：探测失败才回退 HTMLMediaElement；导入后异步生成缩略图。
12. **中文/空格路径**：实测 `%TEMP%\视频测试 目录\素材 文件.mp4` 可正常编码与探测。
13. **Rust 端到端测试**：真实生成测试素材并导出，覆盖单层音视频、多层（视频 + 纯色 + 图片）叠加，以及 **中文文字 + 四种效果 + 淡入淡出** 的导出与 ffprobe 断言。
14. **文字层**：时间轴"添加文字"创建 3 秒片段；Inspector 可编辑内容、字体、字号、颜色、对齐、描边颜色/宽度、背景色、阴影、水平/垂直位置；Canvas 预览真实绘制；MP4 用 `drawtext` 烧录。
15. **字幕**：时间轴"添加字幕"创建字幕片段；Inspector 编辑文本/样式/时间；"导入 SRT"按时间生成字幕片段（重叠条目跳过并提示）；"导出 SRT"按字幕片段生成标准 SRT 文件。
16. **转场**：相邻片段可添加淡入淡出或擦除（从左到右），时长校验（不超过任一相邻片段一半）；片段显示 ⇄ 标记；预览用 Canvas 裁剪，导出用 `fade` 或 `geq` alpha 遮罩。
17. **效果**：媒体片段可添加/删除/启用/调参/上移/下移亮度、对比度、饱和度、色温、模糊；Canvas 预览用 CSS 滤镜与色温叠加近似；导出按效果顺序逐个追加 FFmpeg 滤镜。
18. **撤销/重做**：文字、字幕、效果（含排序）、转场、素材重定位命令均接入现有命令历史；SRT 批量导入为单次撤销。
19. **错误可见**：转场非相邻/超长/重复、SRT 格式错误、文字为空、无字幕可导出、轨道锁定、重新定位类型不符等均给出明确中文提示，不静默成功。
20. **复制粘贴**：工具栏与 Ctrl+C / Ctrl+V 可用；粘贴到播放头，自动避让已有片段并选中副本；锁定轨道拒绝粘贴。
21. **轨道控制**：轨道头支持静音、独奏、隐藏、锁定、删除；锁定轨道禁止拖拽、裁剪与素材落入；预览与导出统一独奏口径，隐藏仅影响画面、静音仅影响声音。
22. **预览播放器**：播放/暂停/停止、上一帧/下一帧、时间码、进度、音量、完整/1/2/1/4 画质、适应窗口/实际尺寸。
23. **素材管理**：名称搜索、类型筛选、真实缩略图、缺失标记与“重新定位”（保留素材 ID 与片段引用，可撤销）。

## 7. 未完成的功能

阶段 2 任务书中的以下项本轮未完成：

- 溶解转场：模型与校验接受 `dissolve`，导出计划明确告警并跳过，UI 不提供该选项。
- 文字逐字动画、阴影模糊、字体文件选择器：当前阴影为固定偏移无模糊，字体限定四类系统字体。
- 代理文件生成、素材重命名/分组、重复素材归并。
- 音频自动化曲线、波形内直接裁剪、音频淡入淡出独立控制（当前由转场同时作用于片段音频）。
- 多选片段与框选。
- 安装器与 Windows 10/11 人工验收。

## 8. 仅部分完成的功能

- **波形**：时间轴已绘制真实峰值；尚未支持波形内拖拽调音量或裁剪。
- **多轨编辑**：文档与渲染支持多视频/音频/文字/字幕轨；轨道顺序调整仍通过新增/删除轨道完成，未提供拖拽排序。
- **预览播放器**：停止/逐帧/音量/画质/缩放已接入；未提供帧率丢帧统计与代理预览。
- **文字/字幕样式**：描边、背景、固定偏移阴影已进入预览与导出；阴影无模糊，导出字体按 family + 粗细映射到系统字体，可能与浏览器字形略有差异。
- **效果**：导出按用户顺序逐个追加滤镜；Canvas 预览用 CSS 滤镜与半透明色温叠加，属于近似实现，未做逐像素一致性验证。
- **转场**：淡入淡出为边界淡出/淡入；擦除为“经背景”的左→右揭示，不构造真实重叠素材，因此不是前后画面交叉擦除。
- **素材管理**：支持搜索/类型筛选/缺失重定位；未实现代理、分组、重复归并。
- **硬件编码回退**：已实现 h264_mf 失败回退 libopenh264；但未在无硬件编码器的机器上实测回退路径。

## 9. 测试命令

```powershell
corepack pnpm format
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
# Rust（apps/desktop/src-tauri）
$env:RUSTUP_TOOLCHAIN='1.94.0'; $env:CARGO_HOME='E:\视频剪切工具\.cargo-home'; cargo test --lib
$env:RUSTUP_TOOLCHAIN='1.94.0'; $env:CARGO_HOME='E:\视频剪切工具\.cargo-home'; cargo build
```

## 10. 测试结果

| 命令 | 结果 |
| --- | --- |
| `pnpm format` | 通过 |
| `pnpm lint` | 通过（0 error / 0 warning） |
| `pnpm typecheck` | 通过（13 个目标） |
| `pnpm vitest run` | 通过：13 个测试文件，138 个用例 |
| `pnpm build` | 通过：web + desktop |
| `cargo test --lib` | 通过：6 个测试，含 3 个真实 MP4 导出 + ffprobe 断言 |
| `cargo build` | 通过（Debug，见第 13 节） |

Rust 测试的实际覆盖：

- `build_args_maps_video_and_audio`：参数含编码器、`[vout]`/`[aout]` 映射、overlay、音频链。
- `build_args_rejects_text_layer_without_content`：文字层缺少内容时明确报错。
- `build_args_maps_text_effects_and_fades`：真实生成文字临时文件，参数含 `drawtext`、`hue`、`fade`、`afade`、`geq` 擦除遮罩，临时文件随守卫清理。
- `export_real_mp4_and_probe_it`：生成 2 秒 320×180 素材 → h264_mf 导出 → ffprobe 断言 `h264`、`aac`、时长 2.0 s（±0.2）。
- `export_multilayer_pip_solid_and_image`：视频 + 纯色 + 带裁切/旋转/透明度的图片三层叠加导出成功。
- `export_real_mp4_with_text_layer`：中文文字 + 描边/阴影 + 亮度/模糊/色温/对比度 + 淡入淡出 + 媒体擦除出/文字擦除入，真实导出后 ffprobe 断言 320×180、H.264、AAC。

TypeScript 新增覆盖：

- SRT 解析/序列化（多行、CRLF、缺少序号、非法时间、往返）。
- 字幕片段映射为 text 图层；淡入淡出与擦除转场；效果传递与顺序；独奏预览口径。
- 相邻片段转场添加/删除与非法时长；批量添加片段单次撤销。
- 会话层文字/字幕创建、SRT 导入导出、转场添加删除、复制粘贴、锁定轨道拒绝粘贴。
- 素材重定位命令保留 ID 且可撤销。

另做过的手工验证：

- `h264_mf` 与 `libopenh264` 分别用 lavfi 测试源出片，ffprobe 均为 640×360 / 25 fps / 2.0 s。
- 中文与空格路径下编码、探测成功。

## 11. 未执行的测试

- 桌面 GUI 启动、点击导入、添加文字/字幕、导入 SRT、添加效果/转场、点击导出的人工流程。
- 通过 Tauri `invoke` 调用 `export_mp4` 的真实 IPC 往返（Rust 单元测试直接调用内部函数）。
- 取消导出的并发实测（已实现，未构造耗时任务验证）。
- 硬件编码失败 → 软件回退的真实触发（本机 h264_mf 可用）。
- 4K、长视频、10 分钟 1080p 性能与内存。
- 预览帧与导出帧的像素一致性对比（文字/效果/转场均未抽帧对比）。
- 桌面端 SRT 保存对话框与文件落盘的人工验证。
- Windows 11、安装器、断网。

## 12. 构建命令

```powershell
corepack pnpm build
$env:RUSTUP_TOOLCHAIN='1.94.0'; $env:CARGO_HOME='E:\视频剪切工具\.cargo-home'; cargo build
```

## 13. 构建结果

- 前端 `apps/web/dist`、`apps/desktop/dist` 构建成功。
- 桌面 Debug 构建成功（dev profile，13.07 s，`videostudio-desktop.exe` 15,913,472 字节）。
- 未执行 `cargo tauri build`（NSIS/MSI）。

## 14. 构建产物位置

- `apps/desktop/src-tauri/target/debug/videostudio-desktop.exe`
- `apps/desktop/src-tauri/resources/bin/ffmpeg.exe`、`ffprobe.exe`
- `apps/web/dist/`、`apps/desktop/dist/`

## 15. Windows 实测情况

未通过 GUI 实测。已在 Windows 10 19045 上执行 FFmpeg CLI 与 Rust 端到端测试；中文/空格路径可用。**不声明** Windows 验收通过。

## 16. 性能情况

未做系统性能测试。仅记录测试规模：2 秒 320×180 单层、三层、以及文字 + 四种效果 + 淡入淡出的导出均在 1 秒级完成（Debug 测试进程，含素材生成不计）。真实 1080p 长视频性能待测。

## 17. 已知问题

1. 导入桌面媒体时先把整个文件读入内存生成 Blob URL，大文件内存占用高；后续应改用自定义协议或流式读取。
2. 效果预览与导出为近似对应：对比度用 `curves`、色温用半透明叠加，模糊半径缩放系数不同，可能出现细微差异；未做像素级对比。
3. 文字阴影为固定偏移无模糊；字体按四类系统字体映射，浏览器与 FFmpeg 字形可能不同；字重仅通过粗体字体文件近似。
4. 擦除转场用 `geq` alpha 遮罩实现“经背景”左→右揭示，不是前后画面交叉擦除；`geq` 逐像素计算，长片段可能明显变慢。
5. 溶解转场未实现，导出计划会明确告警并跳过。
6. 相对路径素材导出时按进程工作目录解析，可能失败（已告警）。
7. 音频变速用单级 `atempo` 并夹取 0.5x–2x；超出范围的音画可能不同步。
8. 旋转按原尺寸旋转，四角可能被裁切。
9. 导入桌面媒体时先把整个文件读入内存生成 Blob URL，大文件内存占用高。
10. 导出取消与硬件回退路径未做人工实测。
11. `fs` 插件权限仍为 `**`。

## 18. 风险

- **预览/导出一致性**：Canvas2D 与 FFmpeg 滤镜尚未做像素对比；文字排版、模糊、色温、对比度最可能出现差异，需 GUI 抽帧验证。
- **文字字体依赖**：导出依赖 `C:\Windows\Fonts` 下的字体文件；缺失时会明确报错，不会静默无文字。
- **LGPL 滤镜限制**：当前构建不含 `eq`，效果改用 `hue`/`curves`；未来替换 FFmpeg 构建时需重新验证滤镜可用性。
- **编码器差异**：h264_mf 与 libopenh264 画质/码率控制不同，回退时输出体积可能变化。
- **许可证**：当前为 LGPLv3 构建；若未来加入 GPL 组件必须重新审查。
- **路径与权限**：宽泛 fs 权限、相对路径解析、长路径仍需在打包阶段收紧与验证。
- **IPC 未实测**：前端 `Channel` 进度与 Rust 命令签名只做了类型与编译验证。

## 19. 用户复现步骤

1. 确认二进制存在：

```powershell
Get-ChildItem apps\desktop\src-tauri\resources\bin
.\apps\desktop\src-tauri\resources\bin\ffmpeg.exe -version
```

2. 运行 Rust 端到端测试（真实出片）：

```powershell
cd apps\desktop\src-tauri
$env:RUSTUP_TOOLCHAIN='1.94.0'; $env:CARGO_HOME='E:\视频剪切工具\.cargo-home'
cargo test --lib -- --nocapture
```

3. 启动桌面开发环境：

```powershell
corepack pnpm dev:desktop
```

4. GUI 内验证（需人工执行）：
   - 导入真实视频，检查时长/分辨率来自 ffprobe、素材出现真实缩略图；
   - 把素材拖到轨道，调整位置/缩放/透明度；
   - 点击"添加文字"，在右侧修改内容/字号/颜色/描边/背景/阴影/位置，确认预览同步；
   - 点击"添加字幕"或"导入 SRT"，检查字幕片段时间与文本；再点"导出 SRT"保存并抽查文件；
   - 选中媒体片段，添加亮度/对比度/饱和度/色温/模糊并调整参数；
   - 让两个片段首尾相接，添加 0.5 秒淡入淡出，检查片段上的 ⇄ 标记；
   - 点击"导出"，选择输出 `.mp4`；
   - 观察真实百分比进度，完成后检查输出路径、编码器与文件大小；
   - 用外部播放器播放，或运行：

```powershell
.\apps\desktop\src-tauri\resources\bin\ffprobe.exe -v error -show_streams -show_format "输出.mp4"
```

5. 建议的抽帧对比（需人工执行）：

```powershell
.\apps\desktop\src-tauri\resources\bin\ffmpeg.exe -ss 1 -i "输出.mp4" -frames:v 1 "导出帧.png"
```

将"导出帧.png"与预览暂停在同一时间点的画面并排检查文字位置、效果强弱与转场透明度。

## 20. 阶段验收结果

| 验收项 | 结果 |
| --- | --- |
| 导入真实视频并多轨剪辑 | ffprobe 导入与多轨渲染代码完成；GUI 未实测 |
| 叠加图片/文字/PIP 真实进入 MP4 | 图片/PIP/纯色/中文文字均由 Rust 测试证明进入 MP4 |
| 字幕与 SRT | SRT 解析/序列化单测通过；导入生成字幕片段、导出 SRT 由会话测试覆盖；桌面落盘未人工验证 |
| 转场与效果 | 淡入淡出、擦除与五类效果进入真实导出并由 Rust 测试断言；效果顺序保留；溶解未实现 |
| 波形与素材管理 | 真实波形绘制、搜索/类型筛选、缺失重定位、复制粘贴、轨道锁定/隐藏/独奏代码完成；GUI 未实测 |
| 预览播放器 | 停止/逐帧/音量/画质/缩放代码完成；GUI 未实测 |
| 音频可调整并进入导出 | 音量/增益/延迟/变速/淡入淡出代码完成，Rust 测试含音频轨道并 ffprobe 断言 AAC |
| 导出 MP4 可播放、ffprobe 断言规格 | 通过（Rust 端到端测试：h264/aac/分辨率/时长） |
| 预览与导出一致性 | 未测（未抽帧对比） |
| GUI 人工验收 | 未执行 |

阶段结论：**FFmpeg/ffprobe、真实 MP4 导出、文字、基础字幕与 SRT、淡入淡出/擦除转场、五类基础效果、波形 UI、预览控制、轨道控制、复制粘贴与素材重定位在代码与自动化测试层面完成并通过；溶解转场、文字动画、代理/分组、GUI 人工验收与预览/导出像素对比未完成。** 按任务书要求在此暂停，等待确认后再继续补齐剩余项或进入下一阶段。
