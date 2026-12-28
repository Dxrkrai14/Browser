# Installs the built browser for the current user, checks it registers and opens, then removes it.
$ErrorActionPreference = 'Stop'
function Need($ok, $what) { if (-not $ok) { throw "FAILED: $what" }; Write-Host "ok   $what" }
$setup = Get-ChildItem dist/*Setup*.exe | Select-Object -First 1
Start-Process $setup.FullName -ArgumentList '/S' -Wait
$dir = Join-Path $env:LOCALAPPDATA 'Programs\browser'; $exe = Join-Path $dir 'Browser.exe'
Need (Test-Path $exe) 'installed'
Need (Test-Path (Join-Path $dir 'resources\licences.html')) 'licences included'
Need ((Get-ItemProperty 'HKCU:\Software\RegisteredApplications').Browser) 'offered as a default browser'
$env:BROWSER_DATA = Join-Path $env:RUNNER_TEMP 'browser-data'
$p = Start-Process $exe -PassThru; $session = Join-Path $env:BROWSER_DATA 'Profiles\Default\session.json'
for ($i = 0; $i -lt 60 -and -not (Test-Path $session); $i++) { Start-Sleep -Milliseconds 500 }
Need (Test-Path $session) 'opens and saves its tabs'
Get-Process Browser -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2

# The whole update, as it happens on someone's computer: find it, download it, install it on closing.
$server = Start-Process node -ArgumentList "scripts/update-server.js `"$($setup.FullName)`"" -PassThru -RedirectStandardOutput "$env:RUNNER_TEMP/update.log"
$cache = Join-Path $env:LOCALAPPDATA 'browser-updater\pending'; Remove-Item $cache -Recurse -Force -ErrorAction SilentlyContinue
Set-Content (Join-Path $dir 'resources\app-update.yml') "provider: generic`nurl: http://127.0.0.1:8799`nupdaterCacheDirName: browser-updater"
$marker = Join-Path $dir 'resources\app-update.yml'
$p = Start-Process $exe -PassThru -RedirectStandardError "$env:RUNNER_TEMP/browser.log"
for ($i = 0; $i -lt 240 -and -not (Test-Path (Join-Path $cache 'update-info.json')); $i++) { Start-Sleep -Milliseconds 500 }
if (-not (Test-Path (Join-Path $cache 'update-info.json'))) { Get-Content "$env:RUNNER_TEMP/update.log", "$env:RUNNER_TEMP/browser.log" -ErrorAction SilentlyContinue | Select-Object -Last 30 }
Need (Test-Path (Join-Path $cache 'update-info.json')) 'installed copy found and downloaded an update'
Start-Sleep 3; $p.Refresh(); $p.CloseMainWindow() | Out-Null
for ($i = 0; $i -lt 180; $i++) { Start-Sleep -Milliseconds 500; if ((Test-Path $marker) -and ((Get-Content $marker -Raw -ErrorAction SilentlyContinue) -match 'github')) { break } }
Need ((Get-Content $marker -Raw) -match 'github') 'update installed itself on closing'
for ($i = 0; $i -lt 60 -and (Get-Process '*Setup*', 'Setup*' -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
Need (Test-Path $exe) 'still installed after updating'; Need (Test-Path $session) 'data kept after updating'
Stop-Process $server -Force -ErrorAction SilentlyContinue; Get-Process Browser -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2

Start-Process (Get-ChildItem (Join-Path $dir 'Uninstall*.exe')).FullName -ArgumentList '/S' -Wait
for ($i = 0; $i -lt 40 -and (Test-Path $exe); $i++) { Start-Sleep -Milliseconds 500 }
Need (-not (Test-Path $exe)) 'uninstalled'
Need (-not (Get-ItemProperty 'HKCU:\Software\RegisteredApplications').Browser) 'registration removed'
