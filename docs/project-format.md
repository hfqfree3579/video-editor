# VideoStudio 工程文件格式规范（`.vsproj` v1）

- 文档版本：v1.0（对应 `schemaVersion: 1`）
- 适用范围：桌面端与 Web 端共用的工程序列化格式
- 关联文档：`architecture.md`（ADR-003/004/005）、`rendering.md`（坐标与合成语义）

---

## 1. 总体原则

1. **纯文本 JSON**：UTF-8 无 BOM，缩进 2 空格（写入时），键顺序稳定（便于 diff 与哈希）。
2. **不内嵌媒体**：工程文件不包含视频/音频二进制，只包含引用与探测元数据。缩略图、波形缓存不进入工程文件。
3. **单一真值**：工程文件是唯一真值；SQLite / IndexedDB 只是索引与缓存，删除后可由工程文件重建。
4. **时间一律整数微秒**：字段名统一以 `Us` 结尾，禁止浮点秒。
5. **版本可迁移**：`schemaVersion` 必填，迁移在 `core` 内注册并单测。
6. **未知字段保留策略**：读取时保留未知字段到 `unknown` 附带区，写回时原样输出，降低跨版本丢数据风险（v1 仅对 `extra` 字段生效）。

---

## 2. 文件命名与位置

- 扩展名：`.vsproj`；MIME（Web 下载）：`application/json`。
- 默认文件名：`<项目名>.vsproj`。
- 素材路径策略：默认写入**相对于工程文件所在目录**的路径；跨盘符或用户拒绝相对化时写入绝对路径并标记 `pathKind: "absolute"`。
- 备份：每次保存前若已存在同名文件，按 `*.vsproj.bak1`（最近一版）、`*.vsproj.bak2` 轮换，最多保留 2 版。

---

## 3. 顶层结构

```jsonc
{
  "schemaVersion": 1,
  "kind": "videostudio-project",
  "id": "prj_01J9Z5Q3X8QK4M2N7T1V6B0C3D",
  "name": "未命名项目",
  "createdAt": "2026-12-18T09:30:00.000Z",
  "updatedAt": "2026-12-18T09:45:12.345Z",
  "appVersion": "0.1.0",
  "canvas": {
    "width": 1920,
    "height": 1080,
    "backgroundColor": "#000000"
  },
  "frameRate": { "num": 30000, "den": 1001 },
  "audio": { "sampleRate": 48000, "channels": 2 },
  "assets": [],
  "tracks": [],
  "exportPresets": [],
  "extra": {}
}
```

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `schemaVersion` | integer | 是 | 当前为 `1`；读取时高于程序支持版本则拒绝打开并提示升级程序 |
| `kind` | `"videostudio-project"` | 是 | 文件类型判别，防误开 |
| `id` | string | 是 | 项目 ID，`prj_` 前缀 |
| `name` | string | 是 | 展示名，允许重名 |
| `createdAt` / `updatedAt` | ISO-8601 string | 是 | UTC 时间，仅用于展示与草稿比对 |
| `appVersion` | string | 是 | 写入该文件的程序版本，用于问题定位 |
| `canvas` | object | 是 | 画布尺寸与背景色；分辨率与合成坐标系解耦 |
| `frameRate` | Rational | 是 | 时间线帧率，如 23.976=`{num:24000,den:1001}`、29.97=`{30000,1001}`、30=`{30,1}` |
| `audio` | object | 是 | 工程音频基准参数，导出时以预设可覆盖 |
| `assets` | MediaAsset[] | 是 | 素材表 |
| `tracks` | Track[] | 是 | 轨道表（顺序即层级顺序，先渲染 index 小的） |
| `exportPresets` | ExportPreset[] | 是 | 预设列表，至少含一个默认 MP4 预设 |
| `extra` | object | 否 | 预留扩展区，未识别字段保留在此 |

---

## 4. 素材（MediaAsset）

```jsonc
{
  "id": "ast_01J9Z5R1A2B3C4D5E6F7G8H9J0",
  "kind": "video",
  "name": "clip-a.mp4",
  "source": {
    "type": "file",
    "pathKind": "relative",
    "path": "media/clip-a.mp4"
  },
  "durationUs": 12345678,
  "probe": {
    "container": "mp4",
    "video": { "codec": "h264", "width": 1920, "height": 1080, "frameRate": { "num": 30, "den": 1 }, "rotation": 0, "pixelFormat": "yuv420p" },
    "audio": { "codec": "aac", "sampleRate": 48000, "channels": 2, "bitRate": 128000 }
  },
  "thumbnail": { "frameUs": 1000000, "cacheKey": "ast_01J9Z5R1" },
  "proxy": null,
  "hash": "sha256:9f2c...",
  "importedAt": "2026-12-18T09:31:00.000Z",
  "missing": false
}
```

字段约定：

- `kind`：`video | audio | image`。文字/形状不是素材，而是片段类型（见第 5 节）。
- `source.type`：
  - `file`：本地文件，含 `pathKind`（`relative | absolute`）与 `path`（统一使用 `/` 分隔）。
  - `url`：Web 端远程资源（V1 仅在明确允许时启用）。
- `durationUs`：图片为 `null`；缺失素材保留原值，不置零。
- `probe`：来自 FFprobe（桌面）或 `HTMLMediaElement`+`WebCodecs`（Web）。**探测结果必须来自真实媒体**，不得填充推测值；无法获得的字段写 `null` 并在 UI 标注“未知”。
- `rotation`：源素材的显示旋转角（0/90/180/270），合成时参与变换。
- `thumbnail.cacheKey`：缩略图缓存键，指向索引库/缓存目录，不在工程文件内联图片。
- `hash`：可选，导入时按前 1MB + 文件大小计算，用于缺失素材重定位时的候选匹配。
- `missing`：运行时状态，保存时应写回 `false` 或省略；读取后由 `MediaManager` 重新判定。

---

## 5. 轨道与片段

### 5.1 轨道（Track）

```jsonc
{
  "id": "trk_v1",
  "kind": "video",
  "name": "视频 1",
  "index": 0,
  "muted": false,
  "locked": false,
  "hidden": false,
  "height": 64,
  "gain": 1.0,
  "clips": []
}
```

- `kind`：`video | audio`。PIP 通过“多条 video 轨 + 片段变换”实现，不引入独立 `overlay` 轨道类型（V1 简化；V2 若引入调整层再扩展）。
- `index`：同一工程内唯一，越小越底层（先绘制）。
- `clips` 必须按 `timelineStartUs` 升序且互不重叠；违反约束视为非法文档，加载时校验失败并给出可读错误。

### 5.2 片段公共字段

```jsonc
{
  "id": "clp_01J9Z6A1B2C3D4E5F6G7H8J9K0",
  "kind": "media",
  "assetId": "ast_01J9Z5R1A2B3C4D5E6F7G8H9J0",
  "timelineStartUs": 0,
  "durationUs": 3000000,
  "sourceInUs": 1500000,
  "speed": { "num": 1, "den": 1 },
  "volume": 1.0,
  "fit": "contain",
  "transform": { "x": 0.5, "y": 0.5, "scale": 1.0, "rotationDeg": 0, "opacity": 1.0 },
  "effects": [],
  "keyframes": [],
  "text": null,
  "label": "片段"
}
```

| 字段 | 说明 |
| --- | --- |
| `kind` | `media`（引用素材）、`text`（标题）、`solid`（纯色/形状底） |
| `assetId` | `kind=media` 必填 |
| `timelineStartUs` | 在时间线上的起点（含） |
| `durationUs` | 时间线占用时长（含剪辑后），必须 > 0 |
| `sourceInUs` | 源素材入点；不可变约束：`sourceInUs + durationUs * speed ≤ 源时长`（`speed > 1` 时占用更多源时长） |
| `speed` | 有理数倍速；`num/den`，V1 仅允许 1/1 |
| `volume` | 0~2 线性增益，音频片段与视频内嵌音轨均生效 |
| `fit` | `contain \| cover \| fill`，源尺寸与画布比例不一致时的适配策略 |
| `transform` | 归一化变换：`x,y` 为图层中心点相对画布的 0~1 坐标；`scale` 为等比缩放；`rotationDeg` 顺时针角度；`opacity` 0~1 |
| `effects` | 效果实例数组，V2 起有内容 |
| `keyframes` | 关键帧轨数组，V2 起有内容；结构见 5.4 |
| `text` | `kind=text` 时的文本内容与样式（见 5.3） |

### 5.3 文字片段

```jsonc
{
  "kind": "text",
  "text": {
    "content": "标题文字",
    "fontFamily": "Microsoft YaHei",
    "fontSizePx": 72,
    "fontWeight": 600,
    "color": "#FFFFFF",
    "backgroundColor": null,
    "align": "center",
    "lineHeight": 1.2,
    "strokeColor": null,
    "strokeWidthPx": 0
  }
}
```

字号以“画布 1080p 基准像素”表达，合成时按 `canvas.height / 1080` 等比缩放，保证不同分辨率下字号视觉一致。

### 5.4 关键帧（V2）

```jsonc
"keyframes": [
  { "param": "transform.scale", "points": [
    { "tUs": 0, "value": 1.0, "interp": "linear" },
    { "tUs": 1000000, "value": 1.2, "interp": "easeInOut" }
  ]}
]
```

- `tUs` 为**片段内相对时间**（0 ~ `durationUs`），换轨/移动不影响关键帧。
- `param` 使用点路径，允许：`transform.x/y/scale/rotationDeg/opacity`、`volume`，V2 扩展蒙版与效果参数。
- `interp`：`linear | easeIn | easeOut | easeInOut | bezier`；`bezier` 时附带 `handles: [x1,y1,x2,y2]`。

---

## 6. 导出预设（ExportPreset）

```jsonc
{
  "id": "pre_mp4_1080p30",
  "name": "MP4 · 1080p30",
  "container": "mp4",
  "videoCodec": "h264",
  "width": 1920,
  "height": 1080,
  "frameRate": { "num": 30, "den": 1 },
  "bitRate": { "mode": "vbr", "target": 8000000, "max": 12000000 },
  "audioCodec": "aac",
  "audioBitRate": 128000,
  "audioSampleRate": 48000,
  "pixelFormat": "yuv420p"
}
```

- 预设不包含本机绝对路径或硬件编码器专属参数；运行时由导出器解析为具体 FFmpeg 参数。
- 默认预设必须存在；用户自定义预设允许新增，`id` 唯一。

---

## 7. ID 规则

- 前缀区分类型：`prj_` / `ast_` / `trk_` / `clp_` / `eff_` / `pre_`。
- 负载使用时间有序的随机字符串（ULID 风格，26 字符 Base32）；`crypto.randomUUID()` 可作为降级实现但需保持前缀一致。
- ID 一旦写入不得复用；复制片段必须生成新 ID 并重映射内部引用（如 `effects[].id`）。

---

## 8. 校验规则（加载时强制执行）

1. 顶层必填字段齐全，`kind` 与 `schemaVersion` 合法。
2. `frameRate.num > 0 && den > 0`；`canvas.width/height > 0`。
3. 轨道 `index` 唯一且连续（允许缺口但会规范化重排并记录日志）。
4. 同一轨道内片段按起点升序、无重叠、`durationUs > 0`。
5. `assetId` 必须存在于 `assets`；引用缺失视为文档损坏（与“素材文件缺失”不同，后者是运行时状态）。
6. 归一化字段范围：`opacity ∈ [0,1]`、`volume ∈ [0,2]`、`speed > 0`。
7. 校验失败时：拒绝进入编辑态，输出“字段路径 + 期望值 + 实际值”，并提供 `导出原始文件` 以便用户反馈。

---

## 9. 版本迁移机制

- 迁移函数注册表：`migrations: Record<number, (doc: any) => any>`，键为“源版本”，逐级 `n → n+1`。
- 打开流程：读文件 → 校验 `schemaVersion` → 逐级迁移 → 全量校验 → 进入编辑态。
- 迁移必须满足：幂等（对已迁移数据不重复改）、可逆性不要求、必须附单测（fixture 前后对比）。
- 文件写入始终使用当前版本号；**不做“降级保存”**。用户若需与旧版本协作，走“导出副本”能力（V4）。
- 破坏性变更（如时间单位、坐标语义）必须提升主版本号并在 `docs` 记录变更说明。

---

## 10. 自动保存、备份与崩溃恢复

| 项目 | 规则 |
| --- | --- |
| 自动保存触发 | 文档变更后 2s 去抖；或每 30s 至少一次；导出前强制一次 |
| 草稿位置 | Desktop：`<AppData>/VideoStudio/autosave/<projectId>/draft.vsproj`；Web：IndexedDB `autosave` store |
| 草稿内容 | 完整工程 JSON + `draftMeta`（源工程路径、`doc.updatedAt`、程序版本、时间戳） |
| 崩溃判定 | 存在 `dirty` 标记且程序下次启动发现未清理 → 判定上次异常退出 |
| 恢复交互 | 提示“发现未保存的更改”，提供“恢复副本 / 忽略并删除”两个明确选项；恢复写入新文件，绝不静默覆盖用户工程 |
| 备份轮换 | 保存前将现有文件复制为 `.bak1`，原 `.bak1` 覆盖 `.bak2` |
| 素材缺失 | 打开时逐个检查可访问性；缺失项在素材面板置灰并提供“重新定位”（可批量选中目录后按文件名+大小+哈希匹配） |

---

## 11. 安全与隐私

- 工程文件按不可信输入处理：禁止 `eval`、禁止从工程文件加载任意模块、禁止自动执行外部命令。
- 相对路径解析必须限制在“工程目录及其子目录”内；出现 `..` 越界或绝对路径时要求用户确认（不静默访问）。
- 不上传用户素材；Web 端所有处理在本地完成。日志不记录素材内容，只记录路径与错误码。
- 工程文件不写入设备唯一标识、用户名等可识别信息（`appVersion` 与时间戳除外）。
