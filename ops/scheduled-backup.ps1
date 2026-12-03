[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$SettingsFile,
    [switch]$Register,
    [ValidatePattern('^([01][0-9]|2[0-3]):[0-5][0-9]$')][string]$At='03:00'
)
$ErrorActionPreference='Stop'
$config=(Resolve-Path -LiteralPath $SettingsFile).Path
$settings=Get-Content -Raw -Encoding UTF8 -LiteralPath $config | ConvertFrom-Json
if($Register){
    $script=(Resolve-Path -LiteralPath $PSCommandPath).Path
    $action=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy RemoteSigned -NonInteractive -File "'+$script+'" -SettingsFile "'+$config+'"')
    $trigger=New-ScheduledTaskTrigger -Daily -At $At
    $options=New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -MultipleInstances IgnoreNew -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 30)
    $account=New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName ('MultiCata Backup '+$settings.ProjectRef) -Action $action -Trigger $trigger -Settings $options -Principal $account
    return
}
$env:PGSERVICE=$settings.PgService
$arguments=@{}
foreach($key in 'PrivateDirectory','ProjectRef','StorageRemote','Recipient','RetentionDays'){
    if($null -ne $settings.$key){$arguments[$key]=$settings.$key}
}
& "$PSScriptRoot/backup.ps1" @arguments
