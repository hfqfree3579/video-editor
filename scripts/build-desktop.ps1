# Build the VideoStudio Windows desktop app (Debug, no installer).
# Stage 2: produces a runnable debug executable for smoke testing.
# Usage: powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1
# NOTE: keep this file ASCII-only. Windows PowerShell 5 misparses UTF-8 without BOM.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# The user-level ~/.cargo/config points crates-io to a broken mirror (404).
# Use a project-local CARGO_HOME so the sparse crates.io index is used.
if (-not $env:CARGO_HOME) {
  $env:CARGO_HOME = Join-Path $root '.cargo-home'
}

# tauri-plugin-dialog / tauri-plugin-fs require rustc >= 1.94.
# Use the rustup toolchain installed for this project (does not change the global default).
if (-not $env:RUSTUP_TOOLCHAIN) {
  $env:RUSTUP_TOOLCHAIN = '1.94.0'
}

Push-Location $root
try {
  corepack pnpm install
  corepack pnpm --filter @videostudio/desktop exec tauri build --debug --no-bundle
} finally {
  Pop-Location
}
