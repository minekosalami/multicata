# Read-only check; never invokes an export, installs software, or registers a task.
[CmdletBinding()]
param([string]$SettingsFile,[long]$InventoryBytes=1337958723,[decimal]$AvailableEgressGB=-1)
$ErrorActionPreference='Stop'
$issues=0
function Check($name,[bool]$ok,$detail){
    if(!$ok){$script:issues++}
    [pscustomobject]@{Check=$name;Ready=$ok;Detail=$detail}
}
foreach($tool in 'supabase','docker','psql','rclone','age','tar','python'){
    $found=Get-Command $tool -ErrorAction SilentlyContinue
    Check $tool ([bool]$found) 'Must be on the backup user PATH'
}
if(Get-Command docker -ErrorAction SilentlyContinue){& docker info --format '{{.ServerVersion}}' 2>$null | Out-Null;Check 'Docker daemon' ($LASTEXITCODE -eq 0) 'Required for CLI dump'}
if(Get-Command python -ErrorAction SilentlyContinue){try{& python -c 'import sys;sys.exit(sys.version_info<(3,11))';$ok=$LASTEXITCODE -eq 0}catch{$ok=$false};Check 'Python 3.11+' $ok 'Required for SHA-256 manifest'}
Check 'Task Scheduler commands' ([bool](Get-Command Register-ScheduledTask -ErrorAction SilentlyContinue)) 'Optional daily schedule'
Check 'First-copy egress' ($AvailableEgressGB -ge 2*$InventoryBytes/1e9) 'Worst case before retries, SQL and normal website traffic; verify the applicable allowance in Usage'
if($SettingsFile){
    $file=Get-Item -LiteralPath $SettingsFile
    $repo=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
    if($file.FullName.StartsWith($repo+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Keep private settings outside the checkout.'}
    $s=Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
    Check 'Settings fields' ([bool]($s.ProjectRef -cmatch '^[a-z0-9]{20}$' -and $s.StorageRemote -match '^[a-z0-9_-]+$' -and $s.Recipient -cmatch '^age1[a-z0-9]{58}$' -and $s.PgService -and $s.RetentionDays -ge 1 -and $s.RetentionDays -le 3650)) 'Use a public recipient, named source remote and protected PostgreSQL service'
    $dir=Get-Item -LiteralPath $s.PrivateDirectory
    Check 'Outside site' ($dir.PSIsContainer -and $dir.FullName -ne $repo -and !$dir.FullName.StartsWith($repo+'\',[StringComparison]::OrdinalIgnoreCase)) 'Private encrypted NTFS volume'
    $drive=[IO.DriveInfo]::new($dir.PSDrive.Root)
    Check 'Free workspace bytes' ($drive.AvailableFreeSpace -gt (4*$InventoryBytes)) ('Minimum staging estimate '+(4*$InventoryBytes)+' bytes; allow extra for SQL and retained full archives')
    $encrypted=$false
    try{$v=Get-BitLockerVolume -MountPoint $drive.Name -ErrorAction Stop;$encrypted=$v.ProtectionStatus -eq 'On' -and $v.VolumeStatus -eq 'FullyEncrypted'}catch{}
    Check 'Verified drive encryption' $encrypted 'If using another encrypted volume, confirm separately'
    if(Get-Command rclone -ErrorAction SilentlyContinue){$names=& rclone listremotes;Check 'Named rclone remote' ($LASTEXITCODE -eq 0 -and $names -contains ($s.StorageRemote+':')) 'Local configuration only'}
}else{Check 'Private settings and disk' $false 'Pass -SettingsFile with your existing private configuration'}
if($issues){exit 1}
