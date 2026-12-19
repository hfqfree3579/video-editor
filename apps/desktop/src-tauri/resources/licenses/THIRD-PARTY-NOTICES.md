# 第三方组件与许可证声明（VideoStudio Local）

- 适用产物：`VideoStudio Local_<version>_x64-setup.exe` 及其安装目录
- 更新日期：2026-12-19
- 结论口径：本文件只描述**实际随包分发**的第三方组件；仓库源码依赖（Rust crates / npm 包）的逐项清单尚未生成，见文末「未完成事项」。

## 1. 随包分发的第三方二进制

| 组件 | 文件 | 版本 | 来源 | 许可证 |
| --- | --- | --- | --- | --- |
| FFmpeg | `resources/bin/ffmpeg.exe` | n8.1.4-42-g989534991c-20261217（n8.1 分支） | BtbN FFmpeg-Builds，`win64-lgpl-8.1` 变体 | LGPL-3.0-or-later（构建含 `--enable-version3`，不含 GPL 组件 libx264/libx265） |
| ffprobe | `resources/bin/ffprobe.exe` | 同上 | 同上 | 同上 |
| OpenH264 | 静态链接进上述 FFmpeg 构建 | 由 BtbN 构建决定（未单独固定版本号） | cisco/openh264 源码 | BSD-2-Clause |

完整许可证原文随包提供：

- `resources/licenses/FFmpeg-LGPLv3.txt`：GNU Lesser General Public License v3 全文（取自 FFmpeg `n8.1` 分支 `COPYING.LGPLv3`）
- `resources/licenses/OpenH264-BSD.txt`：OpenH264 BSD-2-Clause 全文（取自 cisco/openh264 仓库 `LICENSE`）

构建信息（来源 URL、压缩包 SHA-256、ffmpeg 版本、编码器清单、验证命令）见 `resources/bin/FFMPEG_BUILD.json`。

## 2. 不随包分发、仅在运行时使用的组件

| 组件 | 说明 |
| --- | --- |
| Windows Media Foundation（`h264_mf` 编码器） | 操作系统内置组件，不随包分发；导出时优先使用，失败回退 `libopenh264` |
| WebView2 运行时 | 由安装器（`downloadBootstrapper`）在目标机器引导安装，不随包分发；受 Microsoft 许可约束 |
| 系统字体 | 导出文字时按 family 从 `C:\Windows\Fonts` 读取现有字体，不随包分发，也不打包进安装包 |

## 3. H.264 专利提示

- 本项目使用两类 H.264 编码路径：系统 Media Foundation（`h264_mf`）与 OpenH264（`libopenh264`）。
- Cisco 提供的**二进制专利许可**只适用于 Cisco 官方分发的预编译 OpenH264 二进制；本安装包中的 OpenH264 是随 FFmpeg 构建静态链接的源码编译产物，**不适用**该二进制许可。
- 因此正式对外分发前，H.264 相关专利许可策略需单独评估（例如改为仅依赖系统编码器，或获取相应许可）。

## 4. 完整性校验

`resources/bin/SHA256SUMS` 记录随包二进制的 SHA-256，可在安装目录执行：

```powershell
Get-FileHash .\resources\bin\ffmpeg.exe  -Algorithm SHA256
Get-FileHash .\resources\bin\ffprobe.exe -Algorithm SHA256
```

与 `SHA256SUMS` 中的值比对即可发现文件损坏或被替换。构建脚本 `scripts\build-desktop.ps1 -Bundle` 在打包前会重新生成该文件。

## 5. 未完成事项

- Rust crates 与 npm 依赖的逐项许可证清单（计划用 `cargo metadata` / `pnpm licenses` 自动生成）。
- OpenH264 在 FFmpeg 构建中的确切版本号未固定记录。
- 安装包与本声明均未做 TLS 之外的签名与法务审计；安装器未签名，首次运行会触发 SmartScreen 提示。
