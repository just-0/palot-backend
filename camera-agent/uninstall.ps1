<#
  Stops and removes the scheduled task. Files stay, including config.json (with
  the camera password) and reads not sent yet (data\state.json); delete the
  folder to remove them. Run from an elevated PowerShell:

    powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
#>
[CmdletBinding()]
param([string]$TaskName = 'PALOT Camera Agent')
$ErrorActionPreference = 'Stop'

$identity = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Open PowerShell with "Run as administrator" and try again.'
}
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    # Disabled first, or the one-minute trigger could start it again.
    Disable-ScheduledTask -TaskName $TaskName | Out-Null
    Stop-ScheduledTask -TaskName $TaskName
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Task '$TaskName' removed."
} else {
    Write-Host "Task '$TaskName' is not installed."
}
Write-Host "Delete $PSScriptRoot to remove the camera password and the stored reads."
