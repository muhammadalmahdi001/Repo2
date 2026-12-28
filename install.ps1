# Installs the CADbook solver helper for the current user. No administrator rights are needed for the
# files below. Run it again to update. To remove: delete the CADbook folder in %LOCALAPPDATA% and
# cadbook-helper.bat from the Startup folder (Win+R, shell:startup).
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$site = 'https://cadbook.onrender.com'
$home_ = Join-Path $env:LOCALAPPDATA 'CADbook'
$python = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe'
$machine = Join-Path $env:ProgramFiles 'Python312\python.exe'
if (-not (Test-Path $python) -and (Test-Path $machine)) { $python = $machine }

function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed. See the messages above." } }

Write-Host '1/4  Python'
if (-not (Test-Path $python)) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw 'winget is missing. Install "App Installer" from the Microsoft Store, then run this again.'
  }
  winget install -e --id Python.Python.3.12 --scope user --silent --accept-package-agreements --accept-source-agreements
  if (-not (Test-Path $python)) { throw 'Python did not install.' }
}

Write-Host '2/4  CADbook solver files'
New-Item -ItemType Directory -Force $home_ | Out-Null
$zip = Join-Path $env:TEMP 'cadbook.zip'
$unpacked = Join-Path $env:TEMP 'cadbook-unpacked'
Invoke-WebRequest 'https://github.com/muhammadalmahdi001/Repo2/archive/refs/heads/main.zip' -OutFile $zip -UseBasicParsing
if (Test-Path $unpacked) { Remove-Item $unpacked -Recurse -Force }
Expand-Archive $zip $unpacked
if (Test-Path "$home_\python") { Remove-Item "$home_\python" -Recurse -Force }
Copy-Item "$unpacked\Repo2-main\python" $home_ -Recurse
foreach ($dir in 'draw', 'src', 'web\src\kernel', 'web\src\lib', 'web\src\model') {
  if (Test-Path "$home_\$dir") { Remove-Item "$home_\$dir" -Recurse -Force }
  New-Item -ItemType Directory -Force (Split-Path "$home_\$dir") | Out-Null
  Copy-Item "$unpacked\Repo2-main\$dir" "$home_\$dir" -Recurse
}

Write-Host '3/4  Meshing and solver packages (the longest step)'
& $python -m venv "$home_\env"; Check 'Creating the Python environment'
$py = "$home_\env\Scripts\python.exe"
& $py -m pip install --quiet -r "$home_\python\requirements.txt" cad-ccx==2.23.0 deno==2.9.10; Check 'Installing packages'
$deno = "$home_\env\Scripts\deno.exe"
$env:DENO_DIR = "$home_\deno-cache"
& $deno cache --config "$home_\draw\deno.json" "$home_\draw\run.mjs"; Check 'Downloading the drawing engine'
$ccx = & $py -c 'import cad_ccx; print(cad_ccx.executable())'; Check 'Finding CalculiX'

Write-Host '4/4  Starting the helper, now and at every sign-in'
$launcher = "$home_\start-helper.bat"
Set-Content $launcher -Encoding Default -Value @(
  '@echo off',
  'title CADbook solver helper - keep open',
  "set `"CCX=$ccx`"",
  "`"$py`" `"$home_\python\server.py`""
)
if ($env:CADBOOK_KEY) {
  # Paired: run the agent that takes jobs from the site, instead of the browser helper.
  Set-Content $launcher -Encoding Default -Value @(
    '@echo off',
    'title CADbook laptop agent - keep open',
    "set `"CCX=$ccx`"",
    "set `"CADBOOK_KEY=$env:CADBOOK_KEY`"",
    "set `"DENO=$deno`"",
    "set `"DENO_DIR=$home_\deno-cache`"",
    "`"$py`" `"$home_\python\agent.py`""
  )
}
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'cadbook-helper.bat'
Set-Content $startup -Encoding Default -Value "@start `"`" /min `"$launcher`""
if ($env:CADBOOK_KEY -or -not (Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue)) {
  Start-Process $launcher -WindowStyle Minimized
}
Start-Sleep -Seconds 5
if ($env:CADBOOK_KEY) { Start-Process "$site/laptop.html" } else { Start-Process "$site/?laptop=1" }
Write-Host 'Done. If the browser asks about your local network or device, click Allow.'
