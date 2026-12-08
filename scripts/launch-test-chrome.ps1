<#
  Launches a dedicated desktop Chrome test profile with Remote Debugging enabled on port 9222
  without touching your normal Chrome User Data profile.
#>
param(
  [int]$DebugPort = 9222,
  [string]$ProfileDir = "$env:LOCALAPPDATA\MyloraChromeTestProfile",
  [string]$StartUrl = "http://localhost:3000/wallets"
)

$chromeExe = @(
  "C:\Program Files\Google\Chrome\Application\chrome.exe",
  "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $chromeExe) {
  Write-Error "Google Chrome executable not found."
  exit 1
}

New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null
Write-Host "Launching isolated Chrome test profile at: $ProfileDir (CDP port $DebugPort)"
Start-Process -FilePath $chromeExe -ArgumentList @(
  "--user-data-dir=$ProfileDir",
  "--remote-debugging-port=$DebugPort",
  "--remote-allow-origins=*",
  "--no-first-run",
  "--no-default-browser-check",
  $StartUrl
)
