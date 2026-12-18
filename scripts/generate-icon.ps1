# 生成 VideoStudio 应用图标源文件（1024x1024 PNG，自制图形，不使用第三方素材）
# 用法：powershell -ExecutionPolicy Bypass -File scripts/generate-icon.ps1
# 生成后由 `tauri icon` 派生各平台尺寸（见 README 构建说明）。

Add-Type -AssemblyName System.Drawing

$outDir = Join-Path $PSScriptRoot '..\apps\desktop\src-tauri'
$outFile = Join-Path $outDir 'app-icon.png'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$size = 1024
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

$rect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
$rectF = New-Object System.Drawing.RectangleF(0, 0, $size, $size)
$start = [System.Drawing.Color]::FromArgb(255, 76, 141, 255)
$end = [System.Drawing.Color]::FromArgb(255, 123, 92, 255)
$brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $start, $end, 45)
$g.FillRectangle($brush, $rect)

$font = New-Object System.Drawing.Font('Segoe UI', 360, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$format = New-Object System.Drawing.StringFormat
$format.Alignment = [System.Drawing.StringAlignment]::Center
$format.LineAlignment = [System.Drawing.StringAlignment]::Center
$g.DrawString('VS', $font, [System.Drawing.Brushes]::White, $rectF, $format)

$g.Dispose()
$bmp.Save($outFile, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()

Write-Output "icon source generated: $outFile"
