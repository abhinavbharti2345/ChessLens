$ErrorActionPreference = 'Stop'

$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) {
  throw "C# compiler not found at $csc"
}

$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$src = Join-Path $PSScriptRoot "ChessLensLauncher.cs"
$ico = Join-Path $PSScriptRoot "chesslens.ico"
$out = Join-Path $root "ChessLens.exe"

if (Test-Path $ico) {
  & $csc /nologo /optimize+ /target:exe /win32icon:$ico /out:$out $src
} else {
  & $csc /nologo /optimize+ /target:exe /out:$out $src
}
if ($LASTEXITCODE -ne 0) {
  throw "Compilation failed with exit code $LASTEXITCODE"
}

Write-Host "Built $out"
