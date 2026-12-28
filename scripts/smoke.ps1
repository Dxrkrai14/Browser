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
Start-Process (Get-ChildItem (Join-Path $dir 'Uninstall*.exe')).FullName -ArgumentList '/S' -Wait
for ($i = 0; $i -lt 40 -and (Test-Path $exe); $i++) { Start-Sleep -Milliseconds 500 }
Need (-not (Test-Path $exe)) 'uninstalled'
Need (-not (Get-ItemProperty 'HKCU:\Software\RegisteredApplications').Browser) 'registration removed'
