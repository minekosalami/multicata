# Decrypt a sealed archive and run the empty-loopback restoration drill.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Archive,[Parameter(Mandatory)][string]$IdentityFile,
      [Parameter(Mandatory)][string]$PrivateDirectory,
      [ValidateRange(1024,65535)][int]$DatabasePort=54322,
      [ValidateRange(1024,65535)][int]$GatewayPort=54321,
      [ValidatePattern('^[a-z_][a-z0-9_]*$')][string]$DatabaseUser='postgres')
$ErrorActionPreference='Stop'
$archivePath=(Resolve-Path -LiteralPath $Archive).Path
$private=(Resolve-Path -LiteralPath $PrivateDirectory).Path
$repo=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if($private -eq $repo -or $private.StartsWith($repo+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Use a private encrypted volume outside the site.'}
$work=Join-Path $private ('restore-'+[guid]::NewGuid())
New-Item -ItemType Directory -Path $work | Out-Null
$acl=[Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true,$false)
$acl.SetAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    [Security.Principal.WindowsIdentity]::GetCurrent().User,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
$directory=[IO.DirectoryInfo]::new($work)
if($PSVersionTable.PSEdition -eq 'Core'){
    [IO.FileSystemAclExtensions]::SetAccessControl($directory,$acl)
} else {
    $directory.SetAccessControl($acl)
}
$scratch=New-Item -ItemType Directory -Path (Join-Path $work 'scratch')
$savedTemp=@{}
try {
    foreach($variable in 'TEMP','TMP','TMPDIR'){
        $savedTemp[$variable]=[Environment]::GetEnvironmentVariable($variable,'Process')
        [Environment]::SetEnvironmentVariable($variable,$scratch.FullName,'Process')
    }
    & python "$PSScriptRoot/backup-sets.py" verify $archivePath
    if($LASTEXITCODE){throw 'Encrypted archive integrity check failed'}
    & age -d -i $IdentityFile -o "$work/payload.tar" $archivePath
    if($LASTEXITCODE){throw 'Decryption failed'}
    & tar -xf "$work/payload.tar" -C $work
    if($LASTEXITCODE){throw 'Extraction failed'}
    & "$PSScriptRoot/restore-local.ps1" -Payload $work -DatabasePort $DatabasePort -GatewayPort $GatewayPort -DatabaseUser $DatabaseUser
    & python "$PSScriptRoot/backup-sets.py" restored $archivePath
    if($LASTEXITCODE){throw 'Could not record the successful restore'}
} finally {
    foreach($variable in $savedTemp.Keys){
        [Environment]::SetEnvironmentVariable($variable,$savedTemp[$variable],'Process')
    }
}
Write-Output "Restored the ephemeral target. Private drill files are in $work."
