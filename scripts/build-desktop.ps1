# 构建 VideoStudio Windows 桌面端。
# 阶段 1：产出 Debug 可执行文件用于启动验证；正式安装包（NSIS/MSI）在阶段 3 完成。
# 用法：powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# 本机用户级 ~/.cargo/config 把 crates-io 指向了不可用镜像（索引 404）。
# 这里改用项目内独立 CARGO_HOME，默认走 crates.io 稀疏索引，保证构建可复现。
if (-not $env:CARGO_HOME) {
  $env:CARGO_HOME = Join-Path $root '.cargo-home'
}

# tauri 2.13 依赖要求 rustc >= 1.92，而本机默认 stable 为 1.88。
# 使用 rustup 安装的 1.92.0 工具链（不修改全局默认版本）。
if (-not $env:RUSTUP_TOOLCHAIN) {
  $env:RUSTUP_TOOLCHAIN = '1.92.0'
}

Push-Location $root
try {
  corepack pnpm install
  corepack pnpm --filter @videostudio/desktop exec tauri build --debug --no-bundle
} finally {
  Pop-Location
}
