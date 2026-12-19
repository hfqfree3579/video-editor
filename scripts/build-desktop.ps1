# Build the VideoStudio Windows desktop app.
# Default (no switch): Debug executable without installer, for smoke testing.
# -Bundle: release build plus NSIS installer (VideoStudio Local_<version>_x64-setup.exe).
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1
#   powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -Bundle
# NOTE: keep this file ASCII-only. Windows PowerShell 5 misparses UTF-8 without BOM.

param(
  [switch]$Bundle
)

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
  if ($Bundle) {
    # Regenerate checksums for the bundled FFmpeg binaries before packaging.
    $binDir = Join-Path $root 'apps\desktop\src-tauri\resources\bin'
    $lines = @()
    foreach ($name in @('ffmpeg.exe', 'ffprobe.exe', 'FFMPEG_BUILD.json')) {
      $path = Join-Path $binDir $name
      if (-not (Test-Path $path)) {
        throw "missing bundled resource: $path"
      }
      $hash = (Get-FileHash $path -Algorithm SHA256).Hash.ToLower()
      $lines += "$hash  $name"
    }
    Set-Content -Path (Join-Path $binDir 'SHA256SUMS') -Value $lines -Encoding ASCII
    corepack pnpm --filter @videostudio/desktop exec tauri build --bundles nsis
  } else {
    corepack pnpm --filter @videostudio/desktop exec tauri build --debug --no-bundle
  }
} finally {
  Pop-Location
}
