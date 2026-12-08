param(
  [Parameter(Mandatory = $true)]
  [string]$DumpFile,
  [switch]$VerifyOnly,
  [switch]$ConfirmOverwrite
)

$ErrorActionPreference = "Stop"

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$resolvedDump = if ([System.IO.Path]::IsPathRooted($DumpFile)) { $DumpFile } else { Join-Path $repoRoot $DumpFile }
if (-not (Test-Path $resolvedDump)) {
  throw "Backup archive not found: $resolvedDump"
}

$pgRestore = Get-Command pg_restore -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $pgRestore) {
  $pgRestore = Get-ChildItem "C:\Program Files\PostgreSQL\*\bin\pg_restore.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending |
    Select-Object -First 1 -ExpandProperty FullName
}
if (-not $pgRestore) {
  throw "pg_restore executable not found in PATH or C:\Program Files\PostgreSQL\*\bin"
}

if ($VerifyOnly) {
  $toc = & $pgRestore "--list" $resolvedDump
  if ($LASTEXITCODE -ne 0) {
    throw "pg_restore --list failed (archive may be corrupt)"
  }
  $tableCount = ($toc | Select-String "TABLE ").Count
  Write-Output "Backup archive verified cleanly: $resolvedDump ($tableCount table entries)"
  exit 0
}

if (-not $ConfirmOverwrite) {
  throw "Refusing destructive restore without -ConfirmOverwrite flag. Pass -VerifyOnly for a non-destructive archive check."
}

$envPath = Join-Path $repoRoot ".env"
$dbUrlLine = Get-Content $envPath | Where-Object { $_ -match '^\s*DATABASE_URL=' } | Select-Object -First 1
if (-not $dbUrlLine) {
  throw "DATABASE_URL not found in .env"
}
$dbUrl = ($dbUrlLine -replace '^\s*DATABASE_URL=', '').Trim().Trim('"').Trim("'")
$cleanDbUrl = ($dbUrl -replace '\?schema=[^&]+$', '' -replace '([?&])schema=[^&]+&?', '$1').TrimEnd('?').TrimEnd('&')

& $pgRestore "--clean" "--if-exists" "--no-owner" "--no-acl" "--dbname=$cleanDbUrl" $resolvedDump
if ($LASTEXITCODE -ne 0) {
  throw "pg_restore failed with exit code $LASTEXITCODE"
}

Write-Output "Restore completed cleanly from $resolvedDump"
