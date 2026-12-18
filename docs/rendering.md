# VideoStudio 渲染、预览与导出一致性方案

- 文档版本：v1.0
- 关联：`architecture.md`（ADR-003/007/008）、`project-format.md`（坐标与时间语义）

---

## 1. 目标与硬约束

1. 预览与最终导出使用**同一套时间计算、同一套效果参数、同一套图层顺序**。
2. 不允许“预览显示合成、导出丢掉图层/音频/效果”的情况（任务书验收标准 2、5）。
3. 浏览器与 WebView2 的编码能力不同，能力差异必须显式检测并告知，不假设 H.264 到处可用。
4. 预览必须是实时的：1080p 时间线在常见笔记本上拖动播放头不得出现长时间白屏。

---

## 2. 三层职责划分

```text
                     ┌──────────────────────────┐
 ProjectDoc ───────> │ TimelineEvaluator (纯函数) │ ─────> CompositionFrame
                     └──────────────────────────┘              │
                                                               ├──> Canvas2DRenderer（预览）
                                                               └──> FilterGraphBuilder（导出）
```

| 层 | 职责 | 禁止 |
| --- | --- | --- |
| `TimelineEvaluator` | 给定微秒时刻，计算可见图层、属性值（含关键帧插值）、音频自动化值 | 访问 DOM、编解码、写文件 |
| `RendererAdapter` | 把 `CompositionFrame` 画到画布 | 自行决定“某图层该不该显示” |
| `FilterGraphBuilder` | 把 `CompositionFrame` 序列（或整条时间线）翻译成 FFmpeg 滤镜图 | 复制时间计算逻辑 |

关键点：**只有 Evaluator 决定“画什么、画在哪、有多透明”**；渲染器和导出器都只是执行者。这样预览/导出一致性可以被单测覆盖。

---

## 3. 时间模型

### 3.1 基本单位

- 时间线时间：整数微秒 `Us`。
- 帧率：`Rational { num, den }`。
- 帧时长：`frameDurationUs = 1_000_000 * den / num`（浮点中间值，仅用于换算）。
- 帧号换算（唯一实现，位于 `packages/core/src/time.ts`）：

```ts
frameAt(timeUs: Us, fps: Rational): number   // floor((timeUs * num + 1e-6) / (1e6 * den))
timeAtFrame(frame: number, fps: Rational): Us // round(frame * 1e6 * den / num)
frameDurationUs(fps: Rational): number
```

- 舍入策略：帧号用 `floor`（“包含该时刻的帧”），帧起点用 `round`（保证 `timeAtFrame(frameAt(t)) ≤ t`）。测试必须覆盖 23.976 / 29.97 / 59.94 与边界值。

### 3.2 三种时间的映射

```text
时间线时间 t（Us）
  └─> 片段内时间：localUs = t - clip.timelineStartUs
        └─> 源素材时间：sourceUs = clip.sourceInUs + localUs * speed.num / speed.den
```

规则：

- 求值前先裁掉越界部分：`t < clip.timelineStartUs` 或 `t ≥ clip.timelineStartUs + clip.durationUs` 时片段不参与。
- 变速（V2）使用有理数运算并四舍五入到微秒，避免逐帧漂移累积；速度曲线以分段线性方式换算。
- 导出时的帧采样点固定为 `timeAtFrame(n)`，`n = 0..ceil(总时长/帧时长)-1`；预览播放头可落在任意微秒，但绘制时同样按“该微秒对应的可见状态”求值，不做帧对齐补偿。

### 3.3 音画同步

- 音频以 48000Hz 为基准；导出时音频滤镜链使用采样精确的 `atrim`，视频使用 `trim`，两者时间基准同为秒（由微秒整数除法得到，保留 6 位小数）。
- 总时长以“视频帧数 × 帧时长”与“音频样本数 / 采样率”中较大者为准，并在导出日志中记录两者差值；差值 > 1 帧判定为缺陷（测试断言）。

---

## 4. CompositionFrame（评估输出契约）

```ts
interface CompositionFrame {
  timeUs: Us;
  frame: number;
  canvas: { width: number; height: number; backgroundColor: string };
  layers: RenderLayer[];      // 已按轨道 index 升序排好，后者覆盖前者
  audio: AudioMixState[];     // 该时刻活跃的音频源及增益
}

interface RenderLayer {
  clipId: string;
  kind: 'video' | 'image' | 'text' | 'solid';
  sourceTimeUs: Us | null;    // media 类必填
  zIndex: number;
  transform: { x: number; y: number; scale: number; rotationDeg: number; opacity: number };
  fit: 'contain' | 'cover' | 'fill';
  text?: TextStyleResolved;   // 字号已按画布缩放解析
  color?: string;             // solid
  effects: ResolvedEffect[];  // V2
  mask?: ResolvedMask;        // V2
}
```

约束：

- `layers` 的 `zIndex` 单调递增，渲染器不得重排。
- `opacity` 与 `rotationDeg` 已包含关键帧插值结果，渲染器不再二次插值。
- 该结构必须是可 JSON 序列化的纯数据，便于快照测试与导出调试落盘（`--dump-frames` 调试选项）。

---

## 5. 坐标系与变换

- **规范坐标系**：原点在画布左上角，x 向右、y 向下，单位归一化到 `[0,1]`。
- 图层变换语义（与 CSS `transform-origin: center` 一致）：
  1. 计算图层“适配后尺寸”：按 `fit` 与源宽高比得出 `drawW/drawH`（画布像素）。
  2. 以画布中心为基准放置到 `(x*W, y*H)`。
  3. 以图层中心为原点旋转 `rotationDeg`（顺时针）。
  4. 缩放 `scale`；最后应用 `opacity`。
- 文字图层以文本包围盒中心对齐 `(x, y)`；多行文本按 `lineHeight` 排版。
- 源素材 `rotation`（90/270）在“适配前”应用：交换宽高后再计算 `fit`，保证手机竖拍画面正确。
- 画布背景：先铺 `backgroundColor`，再按 `zIndex` 叠加图层。

---

## 6. 预览管线（Canvas 2D 首版）

### 6.1 绘制循环

1. 播放期间使用 `requestAnimationFrame` 驱动；`performance.now()` 推算当前 `timeUs`，不依赖帧计时器累加。
2. 每次渲染调用 `evaluate(doc, timeUs)` 得到 `CompositionFrame` 再绘制。
3. 暂停状态下仅在被编辑命令、播放头位移、尺寸变化时重绘（脏标记）。
4. 视频帧取用：每个 `clipId` 维护一个隐藏 `HTMLVideoElement`（桌面端可用 `asset://` 协议，Web 端用 `blob:`）。seek 时设置 `currentTime = sourceTimeUs / 1e6`，等待 `seeked` 后绘制。
5. 同一 `sourceTimeUs` 的帧结果做 1 帧缓存，避免同一帧内重复 seek。

### 6.2 能力降级

| 能力 | 首版实现 | 降级行为 |
| --- | --- | --- |
| 合成 | Canvas 2D `drawImage` + `globalAlpha` + `setTransform` | 无（基础能力，两端均支持） |
| 混合模式（V2） | `globalCompositeOperation` 映射白名单 | 不支持的混合模式回退为 `source-over` 并在 UI 标注 |
| 蒙版（V2） | 离屏 Canvas 遮罩 + `destination-in` | WebGL/WebGPU 适配器后续替换 |
| 高分辨率预览 | 预览按容器尺寸 × DPR 绘制，非导出分辨率 | 不影响导出清晰度 |

### 6.3 音频监听

- WebAudio `AudioContext` + 每个活跃音频源一个 `AudioBufferSourceNode` 或 `MediaElementAudioSourceNode`，`GainNode` 应用片段音量与自动化。
- 播放头跳转时重建活跃源（简单可靠），不在播放中做复杂重排。
- 音频波形数据由 `media` 包预先解码/抽样为峰值数组（每 1/50 秒一个峰值对），仅用于绘制，不参与混音。

### 6.4 性能预算（1080p，单机基准）

| 场景 | 目标 |
| --- | --- |
| 2 视频 + 1 文字 + 1 音频 播放 | ≥ 30fps，掉帧不累积（丢帧跳过） |
| 播放头拖动 | 单次求值 ≤ 4ms（不含解码） |
| 时间轴 200 片段滚动 | 交互 ≥ 50fps（DOM 虚拟化） |
| 首帧可达时间（打开工程） | ≤ 1.5s（不含素材探测） |

超预算时的优先手段：求值结果缓存、图层裁剪（屏幕外跳过）、缩略图/预览代理（`proxy` 字段预留）。

---

## 7. 导出管线

### 7.1 桌面端：FFmpeg 子进程

```text
ExportRequest → 校验（能力/预设/素材存在性）
             → FilterGraphBuilder（每图层一条链 + overlay 叠加 + 音频 amix）
             → Rust 启动 ffmpeg（-progress pipe:1 -nostats）
             → 进度事件节流（≥200ms 一次）推送到前端
             → 结束：校验输出文件存在、容器可解析、时长/流信息符合预期
```

滤镜图生成要点：

- 视频输入按“片段源入点 + 持续时间”使用 `trim=start=...:duration=...,setpts=PTS-STARTPTS`，不使用输入级 seek 以保证精度。
- 缩放/补边：`scale=w:h:force_original_aspect_ratio=decrease,pad=...`（对应 `fit=contain`）；`cover` 用 `increase` + `crop`；`fill` 用 `scale` 拉伸。
- 变换：`rotate`、`scale`、以及 `overlay=x:y:enable='between(t,start,end)'` 实现时间区间叠加；透明度通过 `format=rgba,colorchannelmixer=aa=<opacity>` 处理。
- 文字：首版通过 `drawtext`（需带字体文件，注意 Windows 字体路径与非 ASCII 路径转义）；若字体渲染不可控则退化为“文字层预渲染为 RGBA 贴图再 overlay”，该退化路径必须在阶段 2 决定其一并写死。
- 音频：每源 `atrim/asetpts → volume → adelay（对齐起点）→ amix(inputs=N:normalize=0)`，最后 `-ar 48000 -ac 2`。
- 编码器选择：优先硬件（`h264_mf`/`h264_nvenc`/`h264_amf`，可用性运行时探测）→ `libopenh264`；不使用 `libx264` 除非许可证方案确定为 GPL（见 `risks-and-licenses.md` R-01）。
- 时长控制：`-t <总时长>` 与帧数对齐；封装 `-movflags +faststart`。

进度与取消：

- 进度由 FFmpeg `out_time_us` / 总时长计算，只有真实数据源，禁止插值伪造。
- 取消 = 终止子进程 + 删除半成品文件 + 释放句柄；`cancel()` 必须可重复调用且幂等。
- 失败分类：输入不可读、编码器不可用、磁盘空间不足、被杀进程、滤镜参数错误（解析 stderr 关键行映射错误码）。

### 7.2 Web 端

| 路径 | 条件 | 输出 | 说明 |
| --- | --- | --- | --- |
| A | `VideoEncoder` 可用且支持 `avc1` | MP4（WebCodecs + 封装器） | 首选；逐帧 `VideoFrame` 送入编码器，音频用 `AudioEncoder` 或离线混音后编码 |
| B | 仅 `MediaRecorder` 可用 | WebM（VP8/VP9/AV1） | 降级；实时录制，时长受限于实时速度，UI 明确提示 |
| C | 均不可用 | 不允许导出 | 明确提示“当前浏览器不支持导出，请使用桌面版”，不得伪成功 |

- Web 端导出同样基于 `CompositionFrame` 逐帧渲染到离屏 Canvas（`OffscreenCanvas` 优先），因此与预览一致。
- Web 端不做“服务端 FFmpeg”承诺；`services/api` 仅为未来预留。

---

## 8. 预览 / 导出一致性保障

| 手段 | 说明 | 阶段 |
| --- | --- | --- |
| 单一 Evaluator | 预览与导出都只调用 `evaluate()` | 1 |
| 快照测试 | 对固定 fixture 在若干时刻求值，序列化 `CompositionFrame` 做黄金文件比对 | 1 |
| 像素抽样比对 | 导出指定帧 → 与预览同帧截图做网格取样，允许阈值内色差（±3/255），位置偏差 ≤ 1px | 2 |
| 音画时长断言 | 导出文件 `duration`、视频帧数、音频样本数与预期一致 | 2 |
| 图层覆盖断言 | 导出帧中每层特征色块可检出（含最底层与最顶层） | 2 |
| 参数一致性 | 关键帧/蒙版参数在预览帧与导出帧中产生相同的几何结果 | 4 |

已知不可完全消除的差异（必须在文档与测试中标注）：

- 浏览器视频解码（尤其 10bit/HDR）与 FFmpeg 解码器的色彩处理差异。
- 文字排版在不同字体环境下的细微度量差异（通过固定字体文件与字号换算缓解）。
- 硬件编码器的量化差异（不影响几何与时长断言）。

---

## 9. 色彩与像素格式

- V1 统一按 sRGB / BT.709 处理，导出写 `-colorspace bt709 -color_primaries bt709 -color_trc bt709`。
- 像素格式默认 `yuv420p`（兼容性优先）；透明素材合成为不透明输出（V1 不导出带 alpha 的格式）。
- HDR / 10bit 输入在 V1 明确标注“按 8bit 处理”，不做 HDR 直通（列入 `risks-and-licenses.md`）。

---

## 10. 缓存与资源释放

- 缩略图：按 `assetId + frameUs` 缓存，LRU 上限（默认 200MB）。
- 预览视频元素：仅在“可见轨道上的活跃片段 + 前后各 1 个片段”范围内保留，其余释放 `src` 并 `load()` 清空。
- 导出进程、WebCodecs 编码器、OffscreenCanvas 在任务结束/取消后必须显式 `close()`/`dispose()`，并在测试中校验无泄漏（对象计数或事件监听数量）。
