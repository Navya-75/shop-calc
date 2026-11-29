param(
  [Parameter(Mandatory=$true)][string]$InputPath,
  [Parameter(Mandatory=$true)][string]$OutputPath,
  [ValidateSet(0,90,180,270)][int]$Rotation = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$image = [System.Drawing.Image]::FromFile((Resolve-Path -LiteralPath $InputPath).Path)
try {
  $rotate = switch ($Rotation) {
    90 { [System.Drawing.RotateFlipType]::Rotate90FlipNone }
    180 { [System.Drawing.RotateFlipType]::Rotate180FlipNone }
    270 { [System.Drawing.RotateFlipType]::Rotate270FlipNone }
    default { [System.Drawing.RotateFlipType]::RotateNoneFlipNone }
  }
  $image.RotateFlip($rotate)
  $parent = Split-Path -Parent $OutputPath
  if ($parent) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
  $image.Save([IO.Path]::GetFullPath($OutputPath), [System.Drawing.Imaging.ImageFormat]::Jpeg)
} finally {
  $image.Dispose()
}
