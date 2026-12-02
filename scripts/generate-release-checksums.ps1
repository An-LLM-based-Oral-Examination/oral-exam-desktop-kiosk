param(
    [string]$ReleaseDirectory = "release"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $ReleaseDirectory -PathType Container)) {
    throw "Release directory not found: $ReleaseDirectory"
}

$files = Get-ChildItem -LiteralPath $ReleaseDirectory -File |
    Where-Object { $_.Extension -in @(".exe", ".blockmap") } |
    Sort-Object Name

if (-not $files) {
    throw "No installer artifacts found under $ReleaseDirectory."
}

$lines = foreach ($file in $files) {
    $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $($file.Name)"
}

$checksumPath = Join-Path $ReleaseDirectory "SHA256SUMS.txt"
$lines | Set-Content -LiteralPath $checksumPath -Encoding utf8
Get-Content -LiteralPath $checksumPath
