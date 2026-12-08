param(
  [string]$OutDir = "backups"
)

$ErrorActionPreference = "Stop"

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$envPath = Join-Path $repoRoot ".env"
if (-not (Test-Path $envPath)) {
  throw "Missing .env file at $envPath"
}

$dbUrlLine = Get-Content $envPath | Where-Object { $_ -match '^\s*DATABASE_URL=' } | Select-Object -First 1
if (-not $dbUrlLine) {
  throw "DATABASE_URL not found in .env"
}

$dbUrl = ($dbUrlLine -replace '^\s*DATABASE_URL=', '').Trim().Trim('"').Trim("'")
# Strip Prisma-specific ?schema= query parameter for libpq compatibility
$cleanDbUrl = $dbUrl -replace '\?schema=[^&]+$', '' -replace '([?&])schema=[^&]+&?', '$1'
$cleanDbUrl = $cleanDbUrl.TrimEnd('?').TrimEnd('&')

$pgDump = Get-Command pg_dump -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $pgDump) {
  $pgDump = Get-ChildItem "C:\Program Files\PostgreSQL\*\bin\pg_dump.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending |
    Select-Object -First 1 -ExpandProperty FullName
}
if (-not $pgDump) {
  throw "pg_dump executable not found in PATH or C:\Program Files\PostgreSQL\*\bin"
}

$targetDir = if ([System.IO.Path]::IsPathRooted($OutDir)) { $OutDir } else { Join-Path $repoRoot $OutDir }
if (-not (Test-Path $targetDir)) {
  New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
}

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dumpFile = Join-Path $targetDir "staking_platform-$timestamp.dump"

& $pgDump "--format=custom" "--no-owner" "--no-acl" "--file=$dumpFile" $cleanDbUrl
if ($LASTEXITCODE -ne 0) {
  throw "pg_dump failed with exit code $LASTEXITCODE"
}

$sizeBytes = (Get-Item $dumpFile).Length
Write-Output "Backup created: $dumpFile ($sizeBytes bytes)"
