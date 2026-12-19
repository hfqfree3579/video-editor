# VideoStudio 发布与打包方案（Windows 优先）

- 文档版本：v1.0（阶段 0）
- 关联：`architecture.md`（ADR-008 导出）、`risks-and-licenses.md`（R-01、R-02、R-07）
- 目标：把“能跑的开发环境”变成“可交付、可复现、可验证的 Windows 桌面产物”，并说清 FFmpeg 分发与许可证检查项。

---

## 1. 交付产物定义

| 产物 | 形态 | 说明 |
| --- | --- | --- |
| Windows 可执行程序 | Tauri 2 release 构建（`videostudio.exe`） | 便携形态，需同目录 runtime 资源 |
| Windows 安装包 | Tauri 捆绑产物：MSI（WiX）与/或 NSIS 安装程序 | 阶段 3 择一为主，另一个作为可选 |
| Web 构建 | `apps/web/dist` 静态资源 | 可直接静态托管 |
| 构建证明 | 构建日志、文件清单（路径/大小/SHA-256）、版本号与构建日期 | 与产物同包交付 |
| 说明文档 | 安装/卸载、首次启动、已知限制、许可证清单 | 阶段 3 产出 |

硬性要求（任务书第十三章第 7 条）：**未实际在 Windows 上启动验证的产物不得宣称“已验证”**。构建成功与运行验证是两件事，报告中必须分开写。

---

## 2. 当前环境可构建性（阶段 0 实测）

| 依赖 | 实测 | 结论 |
| --- | --- | --- |
| Rust / Cargo | 默认 stable 1.88.0（host `x86_64-pc-windows-msvc`）；已安装 **1.92.0** 与 **1.94.0** | tauri 2.13 要求 rustc ≥ 1.92；阶段 2 引入的 `tauri-plugin-dialog/fs` 要求 ≥ 1.94，构建脚本以 `RUSTUP_TOOLCHAIN=1.94.0` 指定，不修改全局默认 |
| MSVC | VS 生成工具 2022 17.14.7（含 VC Tools x64/x86） | 满足链接需求 |
| Windows SDK | 10.0.26100.0 | 满足 WiX/NSIS 与系统 API |
| WebView2 Runtime | 已安装 126.x / 137.x | 本机可运行；安装包仍需声明该前提 |
| Node | 24.17.0（npm 11.13 / corepack pnpm） | 满足 Vite/React |
| FFmpeg | **缺失** | 阶段 2/3 需引入并登记校验和 |
| Cargo 源 | 用户级 `~/.cargo/config` 指向 USTC 镜像，该索引返回 404 | `scripts/build-desktop.ps1` 将 `CARGO_HOME` 指向项目内 `.cargo-home`（走 crates.io 稀疏索引），保证可复现构建；未修改用户全局配置 |
| 磁盘/路径 | 工作目录为中文路径 `e:\视频剪切工具` | 已验证 node/pnpm/vite/tauri 前端构建可用；Rust `target` 与 FFmpeg 参数仍需在中文路径下实测 |

结论：本机具备**本地**构建 Windows 产物的完整链路，不依赖“只能靠 CI”的兜底；但 FFmpeg 需自行引入（见第 4 节）。

---

## 3. Tauri 应用元数据（阶段 1 落地，阶段 3 定稿）

`apps/desktop/src-tauri/tauri.conf.json` 关键字段规划：

```jsonc
{
  "productName": "VideoStudio",
  "version": "0.1.0",
  "identifier": "com.videostudio.app",
  "bundle": {
    "active": true,
    "targets": ["msi", "nsis"],
    "icon": ["icons/32x32.png", "icons/128x128.png", "icons/icon.ico"],
    "resources": ["bin/ffmpeg.exe", "bin/ffprobe.exe"],
    "windows": {
      "webviewInstallMode": { "type": "downloadBootstrapper" }
    }
  }
}
```

决策点（已确认）：

- **安装器格式**：**NSIS 为主**，同时产出 **MSI**（两者都构建；交付说明注明差异与推荐用法）。
- **WebView2**：使用 `downloadBootstrapper`（离线环境改为 `embedBootstrapper` 或提示用户安装）。
- **图标**：必须使用自制图标，不复制第三方品牌素材。
- **版本号**：与 `package.json` 版本保持一致，由构建脚本注入，避免多处手改。
- **签名**：无证书，**未签名交付**；在交付文档与“关于”页面说明 SmartScreen 提示与绕过方式，不伪称已签名。

---

## 4. FFmpeg 集成与分发

### 4.1 二进制管理

| 项目 | 方案 |
| --- | --- |
| 版本 | 固定具体 release（例如 FFmpeg 7.x 某确定构建），不使用 `latest` |
| 来源 | 可复现的官方/受信静态构建（如 BtbN/gyan.dev 的固定 tag），记录下载 URL |
| 存放 | 不入 Git；由 `scripts/fetch-ffmpeg.ps1` 下载 + 校验 SHA-256 到 `apps/desktop/src-tauri/bin/` |
| 打包 | 作为 Tauri `resources` 随包分发；运行时按资源目录解析绝对路径 |
| 校验 | 启动时执行 `ffmpeg -version`，失败给出可读错误（不静默降级） |
| 更新 | 仅通过版本号变更 + 重新校验，不做静默自动更新 |

### 4.2 构建变体与编码器策略（已决策）

| 方案 | 编码器 | 优点 | 代价 | 结论 |
| --- | --- | --- | --- | --- |
| A. LGPL 构建 | `h264_mf`（Media Foundation）/ `h264_nvenc` / `h264_amf` / `libopenh264` | 不传染应用许可；Windows 上硬件编码可用 | 质量/兼容性依赖硬件与 openh264；需运行时探测 | **已采用（2026-12-18）** |
| B. GPL 构建 | `libx264` | 编码质量与参数控制成熟、行为一致 | 分发 GPL 义务（提供源码、许可声明，不能附加限制） | 不采用 |

无论选哪种，导出器都必须：

1. 启动时探测可用编码器（`ffmpeg -encoders`）。
2. 按“硬件 → openh264 → 报错”顺序选择，并把实际使用的编码器写入导出日志与完成提示。
3. 不假设所有机器都能硬件编码（虚拟机、老显卡场景）。

### 4.3 许可证检查项（交付前逐条确认）

- [ ] FFmpeg 构建的 `--enable-gpl` 状态与分发义务已确认。
- [ ] 所用编码库（x264 / openh264 / 硬件）各自的许可证文本随包分发。
- [ ] 应用本身许可证与 FFmpeg 变体兼容（GPL 变体下需评估整体许可）。
- [ ] 专利/授权提示写入“关于”页面与交付文档。
- [ ] 第三方前端依赖许可证清单生成（阶段 3）。
- [ ] 字体/图标不包含未授权商业资源。
- [ ] 分发物不包含任何用户素材或测试用未授权媒体。

---

## 5. 构建流程（可复现）

```text
1. corepack pnpm install --frozen-lockfile
2. corepack pnpm typecheck && corepack pnpm test && corepack pnpm build
3. powershell -File scripts/fetch-ffmpeg.ps1        # 下载并校验 SHA-256
4. corepack pnpm --filter @videostudio/desktop tauri build
5. 产物收集：target/release/videostudio.exe、bundle/msi/*.msi、bundle/nsis/*.exe
6. 生成 release-manifest.json：版本、构建时间、Git 提交（如有）、每个产物的 SHA-256
7. 启动冒烟：安装 → 首次启动 → 导入 → 编辑 → 保存 → 重开 → 导出 → 卸载
```

产物与日志一律输出到 `artifacts/<version>/`，不写入源码目录；构建日志保留原始 stderr。

---

## 6. 安装与卸载行为

- 安装：用户可选安装目录（NSIS）；安装后创建开始菜单快捷方式，可选桌面快捷方式。
- 数据位置：工程文件由用户选择；应用数据（自动保存草稿、日志、缓存）位于 `%APPDATA%\VideoStudio\`。
- 卸载：删除应用与运行时资源；**默认保留**用户工程文件、自动保存草稿与日志，并在卸载完成页说明路径；提供“同时清除应用数据”选项。
- 重装：不覆盖用户工程；若检测到残留草稿，启动时按恢复流程提示。
- 签名：默认不签名（无证书时如实说明），并在交付文档中说明 SmartScreen 提示与绕过方式；若用户提供代码签名证书，则在 CI 中以密钥注入方式签名。

---

## 7. CI 工作流（阶段 3 落地）

```yaml
name: windows-build
on: [workflow_dispatch, push]
jobs:
  build:
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4      # 固定版本，与 packageManager 一致
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: pnpm }
      - run: corepack pnpm install --frozen-lockfile
      - run: corepack pnpm typecheck
      - run: corepack pnpm test
      - run: corepack pnpm build
      - run: pwsh scripts/fetch-ffmpeg.ps1
      - run: corepack pnpm --filter @videostudio/desktop tauri build
      - uses: actions/upload-artifact@v4
        with: { name: videostudio-windows, path: artifacts/** }
```

CI 结论只能写“CI 构建通过 + 产物已上传”；**运行验证**需在真实 Windows 环境执行并单独记录，二者不得混写。

---

## 8. macOS 路径（保留，不承诺交付）

- 复用同一 Tauri 工程与前端；构建目标改为 `aarch64-apple-darwin` / `x86_64-apple-darwin`。
- 需要额外处理：应用公证（notarization）、FFmpeg 二进制为 macOS 架构、`resources` 路径差异、屏幕录制/文件权限声明。
- 当前环境无 macOS，交付文档必须写明“未构建、未验证”。

---

## 9. 发布检查清单（阶段 3 逐项打钩）

1. [ ] 版本号、构建日期、Git 提交号一致且写入“关于”页面。
2. [ ] `typecheck / test / build` 全绿，日志留档。
3. [ ] FFmpeg 与 ffprobe 版本、SHA-256 记录。
4. [ ] MSI/NSIS 产物与便携 EXE 的 SHA-256 记录。
5. [ ] 首次启动、导入（含中文/空格文件名）、编辑、保存、重开、导出、卸载/重装全部实测通过。
6. [ ] 导出产物经 ffprobe 断言（分辨率/帧率/时长/音轨）通过。
7. [ ] 许可证清单与“关于”页面内容一致。
8. [ ] 已知问题与限制写入交付说明（含未签名提示、VFR/10bit 限制、Web 端导出边界）。
9. [ ] 用户快速入门文档可用（3 分钟完成一次剪辑导出）。
