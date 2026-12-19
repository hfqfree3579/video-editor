# Windows EXE 打包方案（阶段 0）

- 文档版本：v1.0（阶段 0，2026-12-18）
- 目标：在 Windows 10/11 x64 上交付可安装、可启动、可真实剪辑与导出的 `VideoStudio Local`。
- 现状：仓库已有 Tauri 2.13 桌面壳，**Debug exe 构建成功**（`apps/desktop/src-tauri/target/debug/videostudio-desktop.exe`）；**尚未制作安装器**，未在干净 Windows 环境安装/升级/卸载测试，未进行代码签名。

---

## 1. 交付物定义

| 交付物 | 说明 | 阶段 |
| --- | --- | --- |
| `VideoStudio-Local_<version>_x64-setup.exe`（NSIS） | 主安装器，首选 | 阶段 5 |
| `VideoStudio-Local_<version>_x64_en-US.msi`（MSI） | 条件允许时提供 | 阶段 5 |
| 便携版（可选） | 解压即用，不写注册表；需明确数据目录 | 阶段 5（可选） |
| 应用主程序 `VideoStudio Local.exe` | 安装后主程序，与安装器区分 | 阶段 1 起 |
| FFmpeg/ffprobe | 经许可证审查的固定版本，随包分发 | 阶段 2 起 |
| 许可证与第三方声明 | `THIRD-PARTY-NOTICES`、FFmpeg/模型许可证 | 阶段 5 |
| 用户说明/安装升级卸载说明/测试报告/已知问题 | 文档交付 | 阶段 5 |

> 不得把开发服务器、浏览器页面或演示界面当作最终软件。

---

## 2. Tauri 2 配置方案

### 2.1 基础配置

| 项 | 计划值 | 备注 |
| --- | --- | --- |
| 产品名 | `VideoStudio Local` | 与任务书一致；现有 `productName` 为 `VideoStudio`，阶段 1 统一 |
| 标识符 | `com.videostudio.editor` | 已有；变更会影响用户数据目录，需谨慎并做迁移 |
| 版本 | 从 `0.1.0` 起按阶段递增 | 与安装器版本、关于页一致 |
| 图标 | 现有图标集 | 保留 ICO/PNG/ICNS |
| 窗口 | 1280×800 起，最小 1024×640 | 支持缩放与高 DPI |
| 打包目标 | `nsis` 主、`msi` 次 | 现有配置已是 `["nsis","msi"]` |
| 安装模式 | `both`（当前用户/全机） | 需实测权限与数据目录差异 |
| 开始菜单/桌面快捷方式 | 开始菜单默认；桌面可选 | 安装器选项中可关闭 |
| 文件关联 | `.vsproj`（可选） | 阶段 5 评估 |

### 2.2 WebView2 策略（需决策）

| 模式 | 行为 | 体积/网络 | 适用 |
| --- | --- | --- | --- |
| `downloadBootstrapper`（当前配置） | 安装时下载 WebView2 引导器 | 小，需联网 | 大多数在线用户 |
| `embedBootstrapper` | 内嵌引导器，仍需联网安装 | 略大 | 引导器下载不稳定时 |
| `offlineInstaller` | 内嵌完整 WebView2 安装包 | 明显增大（约百 MB 级） | 完全离线安装 |
| `fixedRuntime` | 固定 WebView2 运行时随包分发 | 最大，版本可控 | 对运行时版本有强要求 |

**建议**：主安装器使用 `downloadBootstrapper` 并在安装说明中注明需要网络；同时提供离线构建变体（`offlineInstaller`）用于断网环境。最终以阶段 5 实测（干净 Win10/Win11、无 WebView2）结果决定，未实测前不宣称"离线安装可用"。

### 2.3 权限

- `capabilities` 仅保留必要命令与插件权限；文件读写限制在用户选择路径与受控目录。
- 不允许前端任意 shell；FFmpeg 由 Rust 后端受控调用。
- 权限变更必须在阶段报告中列出（新增/删除的权限项）。

---

## 3. FFmpeg / ffprobe 打包

| 项 | 方案 |
| --- | --- |
| 版本 | 固定一个 FFmpeg 主版本与构建号（阶段 2 确定并记录），不跟随最新 |
| 构建 | **LGPL** 构建（BtbN FFmpeg-Builds 的 lgpl 变体或自建），禁止 GPL 组件（libx264/libx265 等） |
| H.264 编码 | 依次尝试 `h264_mf`（Media Foundation）、`nvenc`、`amf`、`qsv`、`libopenh264`；最终回退软件编码 |
| 解码 | 使用 FFmpeg 内置解码器；不支持时给出可读错误 |
| 位置 | `resources/bin/ffmpeg.exe`、`ffprobe.exe`（`bundle.resources`），运行时通过 `resource_dir()` 解析；**禁止写死开发机路径** |
| 校验 | 随包附带 `SHA256SUMS`；启动自检可发现损坏/缺失并提示修复 |
| 许可证 | 附 `ffmpeg-LICENSE`、构建配置（`ffmpeg -version` 输出）、第三方声明；LGPL 合规（动态/静态链接义务）需法务复核 |
| OpenH264 | Cisco 二进制为 BSD 许可并附带 AVC/H.264 专利许可条件；使用其**预编译二进制**才由 Cisco 承担专利费；自行编译源码则需自行承担。是否纳入需阶段 2 实测与法务确认 |
| 调用 | Rust `Command` 参数数组；不经过 shell；参数来自白名单模板；输出/错误解析为结构化进度 |
| 硬件编码 | 启动时探测可用编码器（`ffmpeg -encoders` + 试编码），只展示真实可用项；失败自动回退并提示 |

---

## 4. 安装目录与数据目录

```text
安装目录（Program Files 或用户选择）
  VideoStudio Local.exe
  resources/
    bin/ffmpeg.exe
    bin/ffprobe.exe
    licenses/...
```

| 数据 | 目录 | 卸载行为 |
| --- | --- | --- |
| 设置 | `%AppData%\VideoStudio` | 保留 |
| 缓存/代理/缩略图/波形 | `%LocalAppData%\VideoStudio\cache` | 保留（可清理选项） |
| 模型 | 用户可配置，默认 `%LocalAppData%\VideoStudio\models` | 保留 |
| 恢复/备份 | `%LocalAppData%\VideoStudio\recovery|backup` | 保留 |
| 工程/素材/导出 | 用户选择 | 不触碰 |

要求：安装路径含中文、空格、括号、长路径均可工作；不使用开发机绝对路径；升级不覆盖用户配置。

---

## 5. 构建与 CI

### 5.1 本地构建（现状）

```powershell
corepack pnpm install
corepack pnpm build                     # 前端构建（当前已验证）
powershell -ExecutionPolicy Bypass -File scripts\build-desktop.ps1   # Debug，无安装包（当前已验证）
```

阶段 5 增加：

```powershell
# 需在 1.94.0 工具链与项目内 CARGO_HOME 下执行
corepack pnpm --filter @videostudio/desktop exec tauri build -- --bundles nsis,msi
```

### 5.2 CI 计划

- Windows runner（`windows-latest`）构建；缓存 pnpm store、Cargo registry/target。
- 产物：安装器 + 主程序 + SHA256SUMS + 许可证清单。
- 未签名构建会触发 SmartScreen；CI 中只做构建与单元测试，不宣称"Windows 验收通过"。
- 每次发版记录：FFmpeg 版本/构建号、Rust 版本、Node/pnpm 版本、WebView2 模式。

### 5.3 签名（暂不做）

- 第一阶段未签名交付；安装说明中明确 Windows SmartScreen 提示与"更多信息→仍要运行"步骤。
- 后续可选：购买代码签名证书（EV/OV），在 CI 中签名并时间戳；签名不影响功能验收口径。

---

## 6. Windows 测试矩阵（阶段 5 执行，当前未执行）

| 项 | 环境 | 通过标准 |
| --- | --- | --- |
| 全新安装 | Win10 x64 干净 VM | 安装成功、开始菜单可启动 |
| 首次启动 | 干净 VM（无 WebView2 场景分别测） | 正常进入编辑器 |
| 安装路径 | 含中文、空格、括号 | 安装与运行正常 |
| 升级安装 | 旧版本 → 新版本 | 工程/设置/模型保留，程序正常 |
| 卸载 | 控制面板卸载 | 程序移除，用户数据保留 |
| 卸载清理选项 | 用户选择清理 | 仅清理所选数据 |
| 离线安装/启动 | 断网 | 安装策略按所选 WebView2 模式；启动与核心剪辑可用 |
| 硬件编码 | 有/无可用硬件编码器 | 可用项真实展示；失败自动回退 |
| Windows 11 | Win11 x64 实机/VM | 同 Win10 全流程 |
| 长路径/外接盘 | 移动硬盘、路径被移动/断开 | 明确错误提示与重定位 |

> 当前只有 Windows 10 19045 一台机器，Windows 11 验收必须另备环境；未实测前报告中必须写"Windows 11：未测试"。

---

## 7. 安装器内容清单（阶段 5）

1. 主程序与前端资源。
2. FFmpeg/ffprobe 与许可证、构建信息、SHA256SUMS。
3. 应用图标、版本信息、发布者信息。
4. 第三方许可证与隐私说明。
5. 用户使用说明、安装/升级/卸载说明（可安装后打开）。
6. 已知问题与功能限制说明。

---

## 8. 风险与待确认

| 风险 | 缓解 |
| --- | --- |
| WebView2 缺失导致无法启动 | 安装器内置引导/离线包；启动检测并提示 |
| FFmpeg 许可证/专利合规 | LGPL 构建、附许可证、法务复核、避免 GPL 组件 |
| 未签名触发 SmartScreen | 安装说明；后续签名 |
| 安装器体积过大（离线 WebView2/模型） | 模型按需下载；提供标准/离线两种安装包 |
| 权限与数据目录差异（当前用户 vs 全机） | 实测两种安装模式；数据目录按用户隔离 |
| 中文/长路径 | 统一宽字符 API 与路径测试用例 |
| 硬件编码差异 | 运行时探测 + 软件回退 + 只展示真实可用项 |
| 无法获得 Win11 环境 | 明确标注未测试，不宣称验收通过 |
