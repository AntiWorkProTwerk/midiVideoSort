$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $PSCommandPath
$version = (Get-Content -LiteralPath (Join-Path $scriptDir "VERSION") -Raw).Trim()
$name = "midiVideoSort"
$packageName = "$name-$version"
$outPath = Join-Path $scriptDir "$packageName.zip"
$stageRoot = Join-Path ([System.IO.Path]::GetTempPath()) "$packageName-package"
$stageDir = Join-Path $stageRoot $name

if (Test-Path -LiteralPath $stageRoot) {
    Remove-Item -LiteralPath $stageRoot -Recurse -Force
}
New-Item -ItemType Directory -Path $stageDir | Out-Null

$patterns = @(
    "*.amxd",
    "*.js",
    "*.mp4",
    "README.md",
    "VERSION",
    "video-pack-sources.json"
)

foreach ($pattern in $patterns) {
    Get-ChildItem -LiteralPath $scriptDir -Filter $pattern -File | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $stageDir
    }
}

if (Test-Path -LiteralPath $outPath) {
    Remove-Item -LiteralPath $outPath -Force
}
Compress-Archive -Path (Join-Path $stageRoot $name) -DestinationPath $outPath
Remove-Item -LiteralPath $stageRoot -Recurse -Force

"Wrote $outPath"
