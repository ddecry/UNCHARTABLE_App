$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root "src-tauri\target\release\unchartable-app.exe"
$output = Join-Path $root "output\release"
$executableName = "UNCHARTABLE.exe"
$executable = Join-Path $output $executableName
$checksum = "$executable.sha256"

if (-not (Test-Path -LiteralPath $source)) {
  throw "Portable executable not found. Run npm run build:portable first."
}

New-Item -ItemType Directory -Path $output -Force | Out-Null

if (Test-Path -LiteralPath $executable) {
  Remove-Item -LiteralPath $executable -Force
}

Copy-Item -LiteralPath $source -Destination $executable
$hash = (Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash.ToLowerInvariant()
# LF only, so `sha256sum -c` accepts the file too.
[IO.File]::WriteAllText($checksum, "$hash  $executableName`n")

Write-Output $executable
Write-Output $checksum
