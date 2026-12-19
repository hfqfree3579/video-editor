# VideoStudio Local 统一工程模型（阶段 0 设计）

- 文档版本：v1.0（阶段 0，2026-12-18）
- 实现状态：v2 已在 `packages/core` 落地（阶段 1）：schemaVersion 2、序列结构、v1→v2 迁移与校验；蒙版/关键帧/转场等字段已入模型，编辑 UI 与渲染在阶段 2–4 接入。
- 目标：定义 Basic/Pro 共用、可保存/可迁移、可被预览与导出共同消费的工程数据模型。
- 现状：仓库已有 `schemaVersion = 1` 的模型（见 `packages/core/src/project.ts` 与旧 `docs/project-format.md`）。本文件在保留既有字段语义的基础上设计 **v2**，并给出 v1→v2 迁移方案。

---

## 1. 设计原则

1. **单一文档源**：Basic 只是 Pro 的简化显示，不得有独立文档或"隐藏时删除参数"。
2. **非破坏性**：工程只存引用与编辑参数，不修改原始素材。
3. **时间确定性**：内部时间统一整数微秒 `Us`；帧率为 `Rational`；禁止浮点秒作为唯一基准。
4. **命令化修改**：所有文档变更由 Command 完成，可撤销/重做；UI 状态（选中、缩放、播放头）不入文档。
5. **可迁移**：显式 `schemaVersion` + 迁移链；未知字段保留，不因升级丢数据。
6. **可验证**：文档带校验器与不变式；保存前校验，打开时校验并给出可读错误。
7. **不可注入**：文档中的字符串不得直接拼进 FFmpeg 命令；均由受控参数模板映射。

---

## 2. 时间系统

| 概念 | 表示 | 规则 |
| --- | --- | --- |
| 时间点/时长 | `Us`（整数微秒，`number` 安全整数范围内） | 序列化必须为整数；禁止 `0.033` 这类浮点秒 |
| 帧率 | `Rational { num, den }` | 例如 25/1、30000/1001、60000/1001；不得只存 29.97 |
| 帧序号 | 由 `timeUs` 换算 | `frame = floor(timeUs * num / (1_000_000 * den) + 1e-9)` |
| 帧起点 | `frameStartUs = round(frame * 1_000_000 * den / num)` | 逐帧前后移动、剪辑点吸附统一使用 |
| 时间码 | `HH:MM:SS:FF`（非丢帧首版） | 显示层使用；工程内不存时间码字符串 |
| 采样 | 音频采样率整数 Hz | 与 `Us` 通过 `round(us * rate / 1e6)` 换算 |

- 变速映射：`sourceTimeUs = sourceInUs + f(timelineOffsetUs)`，其中 `f` 由速度曲线/关键帧定义；默认 1x 时 `f(x)=x`。
- 转场：使用相邻片段素材把手（handle）；素材不足时必须提示，不允许负时长。
- 关键帧时间：相对片段起点存储，片段移动/裁剪时按规则同步调整（见 §5.6）。

---

## 3. 实体定义

### 3.1 Project

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `schemaVersion` | number | 当前目标为 2 |
| `kind` | `"videostudio-project"` | 文件类型标识 |
| `id` | string | 工程 ID |
| `name` | string | 工程名 |
| `createdAt` / `updatedAt` | ISO string | 时间戳 |
| `appVersion` | string | 写入时的程序版本 |
| `sequences` | `Sequence[]` | 首版允许 1 条；结构预留多序列 |
| `assets` | `MediaAsset[]` | 素材库 |
| `exportPresets` | `ExportPreset[]` | 导出预设 |
| `aiJobs` | `AIJob[]` | 最近 AI 任务（可裁剪） |
| `settings` | `ProjectSettings` | 预览质量、代理策略、字幕默认样式等工程级设置 |
| `extra` | object | 未知字段保留区 |

### 3.2 Sequence

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 序列 ID |
| `name` | string | 默认"主序列" |
| `width` / `height` | number | 画布尺寸（如 1920×1080） |
| `frameRate` | Rational | 序列帧率 |
| `audio` | `{ sampleRate, channels: 1\|2 }` | 序列音频设置 |
| `backgroundColor` | string | 画布背景色 |
| `tracks` | `Track[]` | 轨道 |
| `markers` | `Marker[]` | 时间线标记（可选） |
| `durationUs` | number（只读派生） | 不持久化，由求值计算 |

### 3.3 Track

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 轨道 ID |
| `kind` | `"video" \| "audio" \| "text" \| "subtitle" \| "adjustment"` | 轨道类型 |
| `name` | string | 显示名 |
| `index` | number | 越小越底层（video）或越先混音（audio） |
| `muted` / `solo` / `locked` / `hidden` | boolean | 轨道状态 |
| `gain` | number | 音频轨道增益（0~4） |
| `height` | number | UI 高度（像素） |
| `clips` | `Clip[]` | 片段，按 `timelineStartUs` 升序（序列化时可乱序，打开时排序） |

### 3.4 Clip

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 片段 ID |
| `kind` | `"media" \| "text" \| "subtitle" \| "solid" \| "adjustment"` | 片段类型 |
| `assetId` | string \| null | 媒体素材引用 |
| `timelineStartUs` | Us | 时间线起点 |
| `durationUs` | Us | 时间线时长 |
| `sourceInUs` | Us | 源素材入点 |
| `speed` | `Rational` | 基础倍速（速度曲线另存） |
| `speedCurve` | `SpeedPoint[]` | 速度关键帧/曲线（Pro） |
| `volume` | number | 片段音量（0~2） |
| `fit` | `"contain" \| "cover" \| "fill"` | 画面适配 |
| `transform` | `Transform` | 归一化位置/缩放/旋转/透明度 |
| `crop` | `Crop \| null` | 裁切（左/右/上/下，0~1） |
| `layerOrder` | number | 同轨/跨轨叠加顺序（可选，默认按轨道 index） |
| `effects` | `EffectInstance[]` | 效果链，按顺序应用 |
| `masks` | `MaskInstance[]` | 蒙版 |
| `keyframes` | `KeyframeTrack[]` | 属性关键帧 |
| `text` | `TextStyle \| null` | 文字内容与样式 |
| `subtitle` | `SubtitlePayload \| null` | 字幕文本/来源/置信度 |
| `audioAutomation` | `AutomationPoint[]` | 音量自动化（Pro） |
| `aiMask` | `AIMaskRef \| null` | AI 分割结果引用（缓存/资产） |
| `label` | string | 显示名 |

不变式：`durationUs > 0`；`timelineStartUs >= 0`；`sourceInUs >= 0`；媒体片段不得超出素材时长（图片/纯色除外）；同轨片段不得重叠（转场占用的把手除外）。

### 3.5 MediaAsset

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 素材 ID |
| `kind` | `"video" \| "audio" \| "image"` | 类型 |
| `name` | string | 显示名 |
| `source` | `{ type: "file"\|"url", pathKind: "relative"\|"absolute", path }` | 引用；相对路径优先 |
| `durationUs` | Us \| null | 图片为 null；其他为真实探测值 |
| `probe` | `MediaProbe` | ffprobe 结果（编码/分辨率/帧率/旋转/采样率/声道/码率） |
| `thumbnail` | `{ frameUs, cacheKey } \| null` | 真实帧缩略图 |
| `waveform` | `{ peaksKey, sampleRate } \| null` | 波形缓存键 |
| `proxy` | `{ path, width, height } \| null` | 代理文件 |
| `hash` | string \| null | 内容哈希（可选，用于重定位/去重） |
| `importedAt` | ISO string | 导入时间 |
| `missing` | boolean | 运行时检测；不持久化为 true 后可自动恢复 |
| `colorSpace` | string \| null | 色彩信息（可选） |

### 3.6 Layer

用于 PIP/文字/图形叠加的统一图层描述（可由 Clip 派生，也可被效果/蒙版引用）：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 图层 ID |
| `kind` | `"video" \| "image" \| "text" \| "shape" \| "adjustment"` | 图层类型 |
| `sourceClipId` | string | 来源片段 |
| `visible` | boolean | 可见性 |
| `opacity` | number | 0~1 |
| `blendMode` | `"normal" \| "multiply" \| "screen" \| "overlay"` | 混合模式（首版 normal） |
| `transform` | `Transform` | 位置/缩放/旋转/锚点 |
| `maskIds` | string[] | 蒙版引用 |

> 首版实现可让 `Layer` 由 `Clip` 求值得出而不单独持久化；当需要图层级独立关键帧/混合时再持久化，迁移保持向后兼容。

### 3.7 Effect / Transition

`EffectInstance`：`{ id, effectType, enabled, params, order? }`，`params` 仅数值/字符串/布尔；效果类型必须来自受支持白名单（亮度、对比度、饱和度、色温、模糊、色度键等）。

`Transition`：`{ id, type: "fade"|"wipe"|"dissolve", durationUs, params, fromClipId, toClipId, alignment: "center" }`。
- 存储位置：序列级 `transitions[]`（推荐）或片段边缘引用；首版采用序列级，便于校验与渲染。
- 需要相邻片段素材把手；不足时 UI 必须提示并禁止或缩短。

### 3.8 Mask

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 蒙版 ID |
| `type` | `"rectangle"\|"ellipse"\|"polygon"\|"bezier"\|"linear-gradient"\|"ai-alpha"` | 类型 |
| `points` | `{x,y}[]` | 归一化坐标（几何蒙版） |
| `position` / `size` / `rotationDeg` | number | 基础变换 |
| `feather` / `expansion` / `opacity` | number | 羽化/扩展/不透明度 |
| `inverted` | boolean | 反向 |
| `keyframes` | `KeyframeTrack[]` | 蒙版参数关键帧 |
| `aiMaskRef` | `{ assetId, mode: "alpha-video"\|"mask-video" } \| null` | AI 分割产物引用 |

实现状态：`rectangle`、`ellipse`、`linear-gradient` 已接入预览与 MP4 导出（多个蒙版按交集生效；`feather` 为相对图层短边的归一化羽化，`expansion` 为相对宽高的扩张量）；蒙版 `positionX/positionY/sizeWidth/sizeHeight/rotation/feather/expansion/opacity` 支持关键帧，时间相对片段起点，`polygon`、`bezier`、`ai-alpha` 尚未接入，导出计划会明确告警。

### 3.9 Keyframe

`KeyframeTrack { param: string; points: KeyframePoint[] }`，`KeyframePoint { tUs: Us; value: number; interp: "linear"|"easeIn"|"easeOut"|"easeInOut"|"bezier"; handles?: [number,number,number,number] }`。

参数命名约定（首版已实现）：`positionX`、`positionY`、`scale`、`rotation`、`opacity`，与 `Transform` 字段一一对应；`scaleX`/`scaleY`、`volume`、`crop`、`mask.*` 仍为规划中的扩展参数，写入后不参与求值。片段内相对时间；点按 `tUs` 升序求值，首尾点外夹取首末值；`bezier` 使用起点的 `handles`（缺省为 `0.42,0,0.58,1`）。预览与 MP4 导出共用同一份点集：位置映射为 `overlay` 表达式，缩放为 `scale=eval=frame`，旋转为 `rotate` 时间表达式，不透明度为 `geq` alpha；`bezier` 在导出中按 `easeInOut` 近似。

### 3.10 AudioAutomation

`{ param: "volume"|"pan"; points: { tUs, value, interp }[] }`，首版 volume 0~2；导出时映射为 `volume`/`afade` 或采样为增益曲线。

### 3.11 Subtitle

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 字幕 ID |
| `clipId` | string | 对应字幕片段（时间线区间） |
| `text` | string | 文本（可多行） |
| `language` | string | `zh-CN` 等 |
| `source` | `"manual" \| "ai"` | 来源 |
| `confidence` | number \| null | ASR 置信度（有则记录） |
| `style` | `TextStyle` | 字幕样式（可复用文字样式） |

字幕片段与时间线片段共用 `timelineStartUs/durationUs`；SRT 导入/导出以字幕片段集合为准。

`TextStyle` 在内容/字体/字号/颜色/对齐/描边/背景/阴影之外增加可选 `animation: { in, out, durationUs }`，类型为 `"none"|"fade"|"slide-up"|"slide-down"`；时间相对片段起点，位移幅度为画面高度的 8%，单侧时长夹取到 0~2 秒。预览按帧求值透明度与位移，导出编译为 `drawtext` 的 `alpha` 与 `y` 时间表达式；两侧均为 `none` 时不产生动画参数。

### 3.12 ExportPreset

在现有基础上增加：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `container` | `"mp4"` | 首版仅 MP4 |
| `videoCodec` | `"h264"` | 首版 H.264 |
| `encoderPreference` | `"auto"\|"hardware"\|"software"` | 自动/硬件/软件 |
| `width`/`height`/`frameRate` | number/Rational | 输出规格 |
| `bitRate` | `{ mode, target, max }` | 码率 |
| `audioCodec` | `"aac"` | AAC |
| `audioBitRate`/`audioSampleRate` | number | 音频参数 |
| `pixelFormat` | `"yuv420p"` | 兼容性优先 |
| `subtitlesBurned` | boolean | 是否烧录字幕 |

### 3.13 AIJob / ModelMetadata

`AIJob`：`{ id, type: "segmentation"|"asr"|"model-download", status, progress, target{clipId/assetId}, modelId, createdAt, startedAt, endedAt, error, outputs[] }`。状态：`queued/preparing/running/finalizing/completed/failed/canceled`。

`ModelMetadata`：`{ id, kind: "segmentation"|"asr", name, version, license, sourceUrl, sha256, sizeBytes, installedAt, installPath, status: "not-installed"|"downloading"|"verifying"|"installed"|"corrupted"|"incompatible", hardware: { cpu, directml }, runtime: "onnxruntime"|"whisper.cpp" }`。

---

## 4. 文件格式与路径

- 扩展名：`.vsproj`；内容为 UTF-8 JSON（缩进 2 空格，便于 diff）。
- 顶层必须包含 `schemaVersion`、`kind`；未知字段写入 `extra`/保留原位。
- 素材路径优先相对工程目录；无法相对时使用绝对路径并标记 `pathKind: "absolute"`。打开时若路径失效，标记缺失并提示重定位，不自动删除引用。
- 保存策略：写临时文件 → fsync/关闭 → 原子替换；自动保存写入恢复目录，不直接覆盖用户文件。
- 工程备份：保留最近 N 份（默认 3），可在设置中调整。

示例（节选）：

```json
{
  "schemaVersion": 2,
  "kind": "videostudio-project",
  "id": "prj_x",
  "name": "示例工程",
  "sequences": [
    {
      "id": "seq_1",
      "width": 1920,
      "height": 1080,
      "frameRate": { "num": 30000, "den": 1001 },
      "audio": { "sampleRate": 48000, "channels": 2 },
      "tracks": [
        {
          "id": "trk_v1",
          "kind": "video",
          "index": 0,
          "clips": [
            {
              "id": "clp_1",
              "kind": "media",
              "assetId": "ast_1",
              "timelineStartUs": 0,
              "durationUs": 5000000,
              "sourceInUs": 0,
              "speed": { "num": 1, "den": 1 },
              "volume": 1,
              "transform": { "x": 0.5, "y": 0.5, "scale": 1, "rotationDeg": 0, "opacity": 1 },
              "effects": [],
              "masks": [],
              "keyframes": []
            }
          ]
        }
      ]
    }
  ],
  "assets": [],
  "exportPresets": []
}
```

---

## 5. 版本与迁移

### 5.1 版本策略

- 破坏性结构变化必须提升 `schemaVersion`。
- 迁移函数注册在迁移链：`v1 → v2 → ...`，逐级执行，纯函数、可单测。
- 迁移失败必须保留原文件并给出可读错误，禁止覆盖原工程。

### 5.2 v1 → v2 映射

| v1 字段 | v2 处理 |
| --- | --- |
| 顶层 `canvas` / `frameRate` / `audio` | 移入 `sequences[0]`（`width/height/backgroundColor/frameRate/audio`） |
| 顶层 `tracks` | 移入 `sequences[0].tracks` |
| `tracks[].clips[].transform/fit/text/color/effects/keyframes` | 原样保留；新增 `masks: []`、`speedCurve: []`、`audioAutomation: []`、`aiMask: null` |
| `assets[]` | 原样；新增 `waveform: null`、`missing: false` |
| `exportPresets[]` | 补充 `encoderPreference: "auto"`、`subtitlesBurned: false` |
| 顶层缺失 `sequences` | 由上述字段构造一条主序列 |

迁移必须保证：时间值不变、素材引用不变、命令历史不迁移（历史属于运行时状态）、未知字段保留。

### 5.3 校验

- 打开：结构校验（类型/范围/引用）→ 迁移 → 再校验 → 载入。
- 保存：先校验，失败时禁止保存并提示具体字段路径。
- 校验器需覆盖：ID 唯一、轨道顺序、片段重叠、源入点越界、帧率为正、音频参数范围、蒙版类型白名单、效果白名单。

### 5.4 撤销/重做

- Command 接口：`apply(doc, ctx) → doc`、`revert(doc, ctx) → doc`；文档不可变更新。
- 历史记录只存命令与必要快照，不存 UI 状态；拖拽/滑杆使用 `groupId` 合并为单步。
- 打开/新建/恢复草稿清空历史。

### 5.5 自动保存与崩溃恢复

- 文档变化后去抖写入恢复文件（含时间戳与工程校验信息）。
- 启动检测未正常关闭标记与恢复文件，提示"恢复/忽略"，不静默覆盖。
- 恢复成功后建议"另存为"，避免覆盖原工程。

### 5.6 素材重定位

- 打开工程时逐个检查引用；缺失标记 `missing` 并汇总提示。
- 支持单个/批量重定位：用户选择新文件 → 校验类型/时长/哈希（可选）→ 更新引用 → 保存。
- 缺失期间允许预览占位与编辑，但导出前必须提示。

---

## 6. 未决问题（需阶段 1/2 实现前确认）

1. 转场存储：序列级 `transitions[]` 还是片段边缘内嵌；当前建议序列级。
2. 字幕时间：绝对时间线时间还是相对片段；当前建议字幕片段自身持有时间线区间。
3. 关键帧裁剪策略：入点之前的关键帧"夹取/删除/保留"三选一，需在实现与测试中固定。
4. 图层是否持久化：首版由 Clip 派生，后续独立持久化时的迁移方案。
5. 工程内是否需要保存"预览质量/代理开关"等 UI 偏好（建议放设置而非工程）。
