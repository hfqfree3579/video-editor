# 阶段补充报告：Windows 安装包构建、合规件与桌面 GUI 冒烟

- 报告日期：2026-12-19（本轮为第二批：安装包 + 合规件 + 两项缺陷修复）
- 对应任务书：《VideoStudio Local 正式开发任务书 TRAE 执行版 V1.0》阶段 2 验收项 + 阶段 5 中「Windows EXE 构建、安装器、许可证清单」的提前落地部分
- 本轮目标：把已有能力变成「可安装、可运行、可真实导入剪辑导出 MP4」的使用成果，并补齐安装包合规件
- 结论口径：结论均来自本机实机执行；**未执行的项目在第 11 节逐条列出，不写"通过"**

---

## 1. 阶段名称

阶段补充：Windows 安装包（NSIS）构建 + 随包合规件 + 安装后 GUI 端到端冒烟 + 重开工程缺陷修复。

## 2. 阶段目标

1. 用 Tauri 打出正式安装包（非仅 Debug 可执行文件），确认 ffmpeg/ffprobe 随包分发；
2. 安装包内附带 FFmpeg/OpenH264 许可证全文、第三方声明与二进制校验值；
3. 在含中文与空格的路径下完成安装，验证资源落位与程序启动；
4. 用真实鼠标/键盘操作安装后的程序，走完「导入 → 时间轴 → 效果 → 文字 → 导出 MP4」；
5. 用 ffprobe 与抽帧验证导出产物；验证工程保存/重开与另存为；
6. 保持自动化门禁全绿，并如实记录未执行项。

## 3. 新增文件清单

- `apps/desktop/src-tauri/resources/licenses/FFmpeg-LGPLv3.txt`：FFmpeg `n8.1` 分支 `COPYING.LGPLv3` 全文（上游原文，未改写）
- `apps/desktop/src-tauri/resources/licenses/OpenH264-BSD.txt`：cisco/openh264 `LICENSE`（BSD-2-Clause 原文）
- `apps/desktop/src-tauri/resources/licenses/THIRD-PARTY-NOTICES.md`：随包组件、来源、许可、H.264 专利提示与未完成事项
- `apps/desktop/src-tauri/resources/bin/SHA256SUMS`：ffmpeg.exe / ffprobe.exe / FFMPEG_BUILD.json 的 SHA-256（构建时自动重算）
- `docs/PACKAGING_AND_SMOKE_REPORT.md`（本报告）

构建产物（被 `.gitignore` 忽略）：

- `apps/desktop/src-tauri/target/release/bundle/nsis/VideoStudio Local_0.1.0_x64-setup.exe`

## 4. 修改文件清单

- `apps/desktop/src-tauri/tauri.conf.json`：`productName` 与窗口标题改为 `VideoStudio Local`；`bundle.resources` 增加 `SHA256SUMS` 与三个 licenses 文件。
- `scripts/build-desktop.ps1`：新增 `-Bundle` 开关；打包前重算 `SHA256SUMS`；默认仍为 Debug 无安装包。
- `.gitignore`：新增 `.tmp/`。
- `packages/runtime/src/types.ts`：`RuntimeAdapter` 新增 `resolveMediaUrl(path)`。
- `apps/desktop/src/desktop-runtime.ts`：按路径读取媒体文件生成 Object URL（失败返回 null）。
- `packages/runtime/src/web.ts`：浏览器端返回 null（无路径读取能力）。
- `packages/editor-panels/src/session.ts`：打开工程/恢复草稿后按绝对路径重新挂载素材；另存为后工程名跟随文件名并写回文件。
- `packages/editor-panels/src/session.test.ts`、`packages/editor-shell/src/editor-shell.test.tsx`：补齐运行时契约 mock，新增 2 个重开工程用例、1 个工程名用例。
- `README.md`、`docs/ROADMAP.md`：状态、安装使用与文档索引更新。

## 5. 删除文件清单及原因

- 无源代码删除。

## 6. 已真实完成的项

### 6.1 安装包构建

```powershell
$env:RUSTUP_TOOLCHAIN='1.94.0'; $env:CARGO_HOME='E:\视频剪切工具\.cargo-home'
corepack pnpm --filter @videostudio/desktop exec tauri build --bundles nsis
```

- Release 编译完成（tauri 2.13.1 / tauri-plugin-dialog 2.9.0 / tauri-plugin-fs 2.8.0）。
- 安装包：`VideoStudio Local_0.1.0_x64-setup.exe`，85,403,479 字节（81.45 MiB），安装后主程序 `videostudio-desktop.exe` 11,381,760 字节。
- 安装包 SHA-256：`3CE22E7489A41705E99B05E095442E2F1D8BB2C2F414BB9EE5744FA6D76D4FC7`。
- 打包过程自动下载 NSIS 3.13 与 `nsis_tauri_utils` v0.6.1。

### 6.2 随包合规件

安装后实际落位（静默安装退出码 0，路径含中文）：

```text
E:\视频剪切工具\.tmp\install\videostudio-desktop.exe              11,381,760
E:\视频剪切工具\.tmp\install\uninstall.exe                             81,151
E:\视频剪切工具\.tmp\install\resources\bin\ffmpeg.exe             133,750,784
E:\视频剪切工具\.tmp\install\resources\bin\ffprobe.exe            133,544,960
E:\视频剪切工具\.tmp\install\resources\bin\FFMPEG_BUILD.json              955
E:\视频剪切工具\.tmp\install\resources\bin\SHA256SUMS                    242
E:\视频剪切工具\.tmp\install\resources\licenses\FFmpeg-LGPLv3.txt      7,651
E:\视频剪切工具\.tmp\install\resources\licenses\OpenH264-BSD.txt       1,295
E:\视频剪切工具\.tmp\install\resources\licenses\THIRD-PARTY-NOTICES.md 3,141
```

校验值实测：

```text
ffmpeg.exe        match=True
ffprobe.exe       match=True
FFMPEG_BUILD.json match=True
```

### 6.3 安装后 GUI 冒烟（真实界面操作）

操作应用：`E:\视频剪切工具\.tmp\install\videostudio-desktop.exe`（安装产物，非开发服务器）。

| 步骤 | 实际操作 | 界面真实反馈 |
| --- | --- | --- |
| 启动 | 双击安装产物 | 窗口标题「VideoStudio Local」；媒体/预览/属性/时间轴四区齐全 |
| 导入素材 | 「导入媒体」→ 文件对话框输入 `E:\视频剪切工具\.tmp\smoke\测试素材 01.mp4` | 「已导入 1 个素材」；素材卡显示「视频 · 00:08 · 1280×720」与真实缩略图 |
| 加入时间轴 | 「加到时间轴」两次 | 两条片段首尾相接；工程时长 `00:00:15:29` |
| 添加效果 | 选中片段 → 效果类型「亮度」→「添加效果」→ 滑块调至 1.4 | 出现「启用亮度」勾选、参数 1.4、上移/下移/删除 |
| 添加文字 | 「添加文字」→ 内容改为「冒烟测试 文字」（字号 64、描边 3px 黑） | 新建文字轨与 3 秒文字片段，属性面板显示全部文字样式参数 |
| 导出 | 「导出」→ `00:00:15:29` / `1920 × 1080` / `29.97 fps` →「开始导出」→ 另存为 `导出 冒烟.mp4` | 进度 96%→100%「已完成」；`编码器：h264_mf`、`文件大小：4.17 MB` |
| 播放 | 「播放」后「停止」 | 按钮变「暂停」、时间码到 `00:00:00:05`、无障碍名称显示「音频正在播放」；停止后回 0 |
| 保存工程 | 「保存」→ `冒烟工程.vsproj` | 顶部「已保存」，提示「已保存：…\冒烟工程.vsproj」 |

### 6.4 导出产物校验（ffprobe + 抽帧）

```text
codec_name=h264   width=1920   height=1080   r_frame_rate=30000/1001
codec_name=aac    sample_rate=48000   channels=2
duration=16.016000   size=4377282
```

- 1 秒抽帧：测试图样上叠加白色中文文字「冒烟测试 文字」并带黑色描边 —— 文字真实烧录。
- 9 秒抽帧：同一图样明显更亮、无文字 —— 亮度效果（1.4）与文字时间范围（0~3 秒）按预期生效。
- 属人工抽帧比对，**未做**全帧像素差异统计。

### 6.5 工程文件内容校验

`冒烟工程.vsproj`（7,026 字节）：`schemaVersion=2`、1 个序列（30000/1001、1920×1080）、video 轨 2 个片段、audio 轨、text 轨 1 个片段；文字片段保留 `content/fontFamily/fontSizePx/color/align/strokeColor/strokeWidthPx/shadowColor`；素材保留绝对路径与 ffprobe 元数据。

### 6.6 本轮修复的两个缺陷（已在安装版复测）

1. **重开工程整批误报「素材缺失」**：原先只在内存中保留导入时的 Object URL，重新启动应用后打开工程，所有素材都被标记缺失并要求逐个“重新定位”。
   - 修复：新增 `RuntimeAdapter.resolveMediaUrl(path)`（桌面端按路径读文件生成 Blob URL），打开工程与恢复草稿后自动挂载；只有真正读不到文件的素材才标记缺失。
   - 复测：结束进程后重新启动安装版 → 打开 `冒烟工程.vsproj`，素材卡显示「视频 · 00:08 · 1280×720」且无“缺失/重新定位”提示。
   - 单测覆盖：可读路径不报缺失、读不到仍报缺失。
2. **另存为后工程名不更新**：界面长期显示「未命名项目」。
   - 修复：另存为成功后由 `renameProjectCommand` 把工程名改为文件名（去扩展名），并立即把新名字写回同一文件（文件名与文件内容一致）。
   - 复测：「另存为」→ `重命名验证.vsproj`，顶部与属性面板立即显示「重命名验证」，磁盘文件 `name` 字段同为「重命名验证」。

### 6.7 最终安装版复测（修复后重新打包）

- 重新安装（静默，退出码 0）→ 启动 → 打开 `冒烟工程.vsproj` → 另存为 `重命名验证.vsproj` → 导出 `导出 最终验证.mp4`。
- 导出结果：100%「已完成」、`编码器：h264_mf`、`文件大小：4.17 MB`；ffprobe 为 H.264 1920×1080 + AAC，16.016 s，4,377,282 字节。

## 7. 未完成的功能

- MSI 安装包：只构建 NSIS；配置仍保留 `msi` 目标，但未执行。
- 代码签名：未签名，首次运行触发 SmartScreen。
- 依赖逐项许可证清单：Rust crates 与 npm 包尚未用 `cargo metadata` / `pnpm licenses` 自动生成。
- 应用图标/版本信息/发布者信息未按阶段 5 逐项校核；文件关联（`.vsproj`）未验证。

## 8. 仅部分完成的功能

- **安装验证范围**：只覆盖「当前用户 + 自定义中文目录 + 静默安装」；未测全机安装、默认 Program Files、升级安装、控制面板卸载、断网安装。
- **WebView2 策略**：`downloadBootstrapper`；本机已装 WebView2，**未实测**无 WebView2 时的引导安装。
- **冒烟覆盖面**：GUI 验证了主链路 + 文字/亮度 + 保存/重开/另存为；字幕、SRT、转场、PIP、素材重定位等仍只有自动化与 Rust 出片证据。
- **H.264 专利**：随包 OpenH264 为源码编译静态链接，Cisco 二进制专利许可不适用，需正式分发前评估。

## 9. 测试命令

```powershell
corepack pnpm format
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
powershell -ExecutionPolicy Bypass -File scripts\build-desktop.ps1 -Bundle
```

## 10. 测试结果

| 命令 / 项目 | 结果 |
| --- | --- |
| `pnpm format` | 通过（All matched files use Prettier code style） |
| `pnpm lint` | 通过（0 error / 0 warning） |
| `pnpm typecheck` | 通过（13 个目标） |
| `pnpm test` | 通过：13 个测试文件、140 个用例 |
| `pnpm build` | 通过（web + desktop） |
| `tauri build --bundles nsis` | 通过（含 licenses 与 SHA256SUMS 的安装包） |
| 静默安装（中文路径） | 通过，退出码 0，9 个文件落位 |
| SHA256SUMS 校验 | 通过（3 个文件全部 match=True） |
| GUI 冒烟 8 步 | 通过（见 6.3） |
| ffprobe 校验导出 | 通过（H.264 1920×1080 29.97fps + AAC 48kHz 双声道，16.016 s） |
| 抽帧人工比对 | 通过（1 s 有描边文字、9 s 无文字且更亮） |
| 重开工程素材恢复 | 通过（安装版重启后无缺失提示） |
| 另存为工程名更新 | 通过（界面与文件内 name 均为「重命名验证」） |
| 最终安装版再导出 | 通过（h264_mf，4.17 MB） |

Rust 侧测试本轮未重跑（Rust 代码未改动），沿用阶段 2 记录：`cargo test --lib` 6 个用例通过，含 3 个真实 MP4 导出。

## 11. 未执行的测试

- 取消导出的界面实测（按钮存在，未构造长任务验证中止与半成品清理）。
- 硬件编码不可用 → `libopenh264` 回退的真实触发（本机 `h264_mf` 可用）。
- 无 WebView2 环境安装、断网安装/启动。
- Windows 11 实机、干净虚拟机、升级安装、控制面板卸载。
- MSI 产物；签名安装包；SmartScreen 提示流程。
- 4K / 长视频 / 10 分钟 1080p 的性能与内存。
- 预览 Canvas 与导出帧的全帧像素对比（仅 2 帧人工比对）。

## 12. 构建命令

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-desktop.ps1 -Bundle
```

等价手工命令见 6.1。

## 13. 构建结果

- 前端：`apps/web/dist`、`apps/desktop/dist` 构建成功。
- Release：`videostudio-desktop.exe` 11,381,760 字节。
- 安装包：85,403,479 字节（81.45 MiB）。
- 安装后占用约 280 MB（主要是 ffmpeg/ffprobe 各约 128 MB）。

## 14. 构建产物位置

```text
apps/desktop/src-tauri/target/release/videostudio-desktop.exe
apps/desktop/src-tauri/target/release/bundle/nsis/VideoStudio Local_0.1.0_x64-setup.exe
```

本机安装位置（冒烟用，可用 `uninstall.exe` 删除）：`E:\视频剪切工具\.tmp\install\`。

## 15. Windows 实测情况

- 系统：Windows 10 19045 x64；WebView2 已安装。
- 已实测：安装包构建、静默安装到中文路径、启动、导入（ffprobe + 缩略图）、时间轴、效果、文字、导出 MP4、播放/停止、保存、另存为、重启后重开工程、合规件与校验值落位。
- 未实测：Windows 11、干净环境、默认安装目录、升级与卸载。
- 不声明“Windows 平台验收通过”，仅声明上述用例在本机通过。

## 16. 性能情况

- 16 秒 1080p 时间线（两段 1280×720 素材上采样 + 文字 + 亮度）导出在数秒内完成，编码器 `h264_mf`，输出 4.17 MB，界面全程可交互。
- 未做 CPU/内存/长视频基准测试。

## 17. 已知问题

1. 随包 OpenH264 为源码编译静态链接，Cisco 二进制专利许可不适用，H.264 专利策略需正式分发前评估（已写入 `THIRD-PARTY-NOTICES.md`）。
2. 安装包未签名，SmartScreen 会提示未知发布者。
3. 导入素材仍把整文件读入内存生成 Blob URL（阶段 2 已记录），大文件内存占用高。
4. 时间轴片段在无障碍树中仅以文本节点暴露，脚本化点击需坐标；不影响普通鼠标用户。
5. 导出取消、硬件编码回退、无 WebView2 安装三条路径仍未实机验证。
6. `fs` 插件权限仍为 `**`，未按阶段 5 收紧。
7. 相对路径素材在重开时不会自动挂载（按设计交给“重新定位”），界面会显示缺失提示。

## 18. 风险

- **H.264 专利与 LGPL 合规**：许可证全文已随包，但专利策略与 LGPL 静态链接义务仍需法务复核。
- **安装器依赖联网**：`downloadBootstrapper` 在无 WebView2 的机器上需联网；断网场景应改用 `offlineInstaller` 变体。
- **未签名分发**：用户需手动「更多信息 → 仍要运行」，企业环境可能被拦截。
- **冒烟覆盖有限**：GUI 仅验证主链路，字幕/转场/PIP 等以自动化测试为证据。

## 19. 用户复现步骤

```powershell
# 1. 构建安装包（自动重算 SHA256SUMS）
powershell -ExecutionPolicy Bypass -File scripts\build-desktop.ps1 -Bundle

# 2. 安装（也可双击 setup.exe 走图形安装）
Start-Process "apps\desktop\src-tauri\target\release\bundle\nsis\VideoStudio Local_0.1.0_x64-setup.exe" -Wait

# 3. 启动后：导入媒体 → 加到时间轴 → 添加文字/效果 → 导出（另存为 .mp4）
# 4. 校验产物
apps\desktop\src-tauri\resources\bin\ffprobe.exe -v error -show_entries format=duration,size -show_entries stream=codec_name,width,height "导出 最终验证.mp4"
```

## 20. 待确认事项

1. 是否继续补阶段 2 剩余缺口（文字逐字动画/阴影模糊、音频独立淡入淡出、多选片段）。
2. 是否进入阶段 3（本地 AI：模型中心 + 人像分割 + Whisper 字幕）。
3. 是否把 MSI 产物、代码签名、离线 WebView2 变体、依赖逐项许可清单纳入下一轮。
4. 是否允许把本轮改动提交到 main。

## 21. 第二批：最新成果重打包与 GUI 冒烟（2026-12-19 18:18）

背景：16:41 的安装包早于提交 `25f8da3`（转场/抠像/画中画关键帧/蒙版/贴纸）与 `5e1b383`（文字动画），安装后看不到这些功能。本轮用最新代码重打并安装。

### 21.1 构建

- 命令：`powershell -ExecutionPolicy Bypass -File scripts\build-desktop.ps1 -Bundle`
- Release 编译 1 分 07 秒；安装包构建时间 18:18。
- 安装包：`VideoStudio Local_0.1.0_x64-setup.exe`，85,451,113 字节（81.49 MiB）。
- SHA-256：`DCE370C71C7383E21EF5D224FE675B6A2EF17A487368650990EE2DF8C04700C4`。
- 主程序：`videostudio-desktop.exe` 11,546,624 字节。
- 构建告警：Tauri 给 exe 写入 bundler 类型时遇到文件占用（`另一个程序正在使用此文件`），只影响 updater 元数据；安装包与主程序均正常生成。项目未启用自动更新，不影响使用。

### 21.2 安装

- 静默安装 `/S`，退出码 0；沿用上次安装位置 `E:\剪映测试\VideoStudio Local`。
- 主程序与 `uninstall.exe` 均为本次构建时间戳，确认安装的是新版本。
- `resources` 目录沿用随包 FFmpeg/ffprobe 与合规件（时间戳未变）。

### 21.3 GUI 冒烟

使用 Computer Use 操作已安装程序（pid 21192）：

1. 启动成功，主界面显示媒体、预览、属性、时间轴四个区域。
2. 忽略遗留未保存草稿，提示消失。
3. 点击"添加文字"成功创建 3 秒文字片段，属性面板切到文字样式。
4. 属性面板显示新增的"入场动画 / 出场动画 / 动画时长"控件。
5. 入场动画由"无"改为"淡入"；动画时长由 0.5 s 调到 0.8 s，读回值正确并保持。
6. 出场动画用键盘方向键由"无"改为"淡出"，再改为"上滑退出"，两次读回值均正确。
7. 播放推进到 2.97 s 结尾，停止后播放头回到 0；关闭应用后进程退出，无崩溃。

限制与未覆盖：

- 截图捕获报 `capture_unavailable`，无法做画面像素级人工比对。
- 首次冒烟曾记录"出场动画键盘切换未生效"，复测确认是自动化聚焦与按键投递问题：需先用 `expand` 让下拉获得真实焦点，再按方向键；产品本身的入场/出场下拉键盘切换均生效，已在第二次复测中验证。
- 本轮 GUI 未复测导入素材、转场、抠像、蒙版、贴纸与导出 MP4；这些能力的证据是 184 个前端用例与 18 个 Rust 测试（含 10 个真实 MP4 导出）。
- 预览与导出同帧像素对比、取消导出、硬件编码回退仍未执行。

结论：最新安装包可安装、可启动，文字动画控件可用；本轮只完成针对性 GUI 冒烟，不宣称完整人工验收通过。

