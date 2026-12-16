<#
  Installs the PALOT camera agent as a scheduled task that runs at boot, with
  nobody logged in, as LOCAL SERVICE (no password, no administrator rights).
  Run from an elevated PowerShell, in this folder:

    powershell -ExecutionPolicy Bypass -File .\install.ps1

  Running it again updates the installation.
#>
[CmdletBinding()]
param(
    [string]$NodePath,
    [string]$TaskName = 'PALOT Camera Agent'
)
$ErrorActionPreference = 'Stop'

# Accounts by SID: their names are translated on a Windows in Spanish.
$LocalService = 'S-1-5-19'
$System       = 'S-1-5-18'
$Admins       = 'S-1-5-32-544'
$Users        = 'S-1-5-32-545'

function Invoke-Icacls {
    & "$env:SystemRoot\System32\icacls.exe" @args /Q | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "icacls failed ($LASTEXITCODE): $args" }
}

$identity = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Open PowerShell with "Run as administrator" and try again.'
}

# The permissions of this whole folder are replaced below, so it must hold the
# agent and nothing else.
$dir     = $PSScriptRoot
$agent   = Join-Path $dir 'agent.js'
$config  = Join-Path $dir 'config.json'
$data    = Join-Path $dir 'data'
$runtime = Join-Path $dir 'runtime'
$known   = '.gitignore', 'agent.js', 'config.example.json', 'config.json', 'data', 'install.ps1',
           'lib', 'package.json', 'README.md', 'runtime', 'test', 'uninstall.ps1',
           '.DS_Store', 'desktop.ini'
$foreign = @(Get-ChildItem -LiteralPath $dir -Force | Where-Object { $known -notcontains $_.Name })
if ($foreign.Count -gt 0) {
    throw "This folder must contain only the agent. Found also: $($foreign.Name -join ', ')"
}
if (-not (Test-Path -LiteralPath $config)) {
    throw 'config.json is missing. Copy config.example.json to config.json and fill it in.'
}

# nvm4w puts a link in C:\nvm4w\nodejs that points inside a user profile.
$candidates = @(
    $NodePath
    'C:\nvm4w\nodejs\node.exe'
    (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
    (Join-Path $env:ProgramFiles 'nodejs\node.exe')
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
if ($NodePath -and -not (Test-Path -LiteralPath $NodePath)) { throw "Not found: $NodePath" }
$node = $candidates | Select-Object -First 1
if (-not $node) { throw 'node.exe was not found. Pass it with -NodePath.' }
$version = & $node --version
if ([int]($version -replace '^v(\d+)\..*$', '$1') -lt 20) { throw "Node 20 or newer is needed; $node is $version" }
Write-Host "Node $version at $node"

Write-Host 'Testing config.json...'
& $node $agent --check
if ($LASTEXITCODE -ne 0) {
    Write-Warning 'The test failed. The agent is installed anyway and keeps trying; fix config.json if it is wrong.'
}

# A running copy would lock node.exe.
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Disable-ScheduledTask -TaskName $TaskName | Out-Null
    Stop-ScheduledTask -TaskName $TaskName
    Start-Sleep -Seconds 2
}

# A private copy of node.exe: LOCAL SERVICE cannot read a user profile, and
# "nvm use" or removing that Node version cannot break the agent.
New-Item -ItemType Directory -Force -Path $data, $runtime | Out-Null
$privateNode = Join-Path $runtime 'node.exe'
Copy-Item -LiteralPath $node -Destination $privateNode -Force

# Only administrators change the program; the agent writes only in data\; and
# config.json, with the camera password, is closed to ordinary users.
Invoke-Icacls $dir /reset /T
Invoke-Icacls $dir /setowner "*$Admins" /T
Invoke-Icacls $dir /inheritance:r /grant:r "*${System}:(OI)(CI)F" "*${Admins}:(OI)(CI)F" "*${LocalService}:(OI)(CI)RX" "*${Users}:(OI)(CI)RX"
Invoke-Icacls $data /grant:r "*${LocalService}:(OI)(CI)M"
Invoke-Icacls $config /inheritance:r /grant:r "*${System}:F" "*${Admins}:F" "*${LocalService}:R"

$action = New-ScheduledTaskAction -Execute $privateNode -Argument "`"$agent`"" -WorkingDirectory $dir
# The second trigger is the real restart on failure: Task Scheduler does not
# count a program that exits with an error as failed. While the agent runs, the
# extra starts are ignored (MultipleInstances).
$triggers = @(
    New-ScheduledTaskTrigger -AtStartup
    New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)
)
$principal = New-ScheduledTaskPrincipal -UserId $LocalService -LogonType ServiceAccount -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Principal $principal `
    -Settings $settings -Description 'Forwards plate reads from the camera to PALOT.' -Force | Out-Null

Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 5
$state = (Get-ScheduledTask -TaskName $TaskName).State
Write-Host "Task '$TaskName' is $state."
if ($state -ne 'Running') { Write-Warning 'The agent is not running. Look at the log below.' }
$log = Join-Path $data 'agent.log'
if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Encoding UTF8 -Tail 10 }
Write-Host "Log: $log"
