# Run from the project's root. The staging area must be private, encrypted and outside Git.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$PrivateDirectory,
    [Parameter(Mandatory)][ValidatePattern('^[a-z0-9]{20}$')][string]$ProjectRef,
    [ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$StorageRemote,
    [switch]$LinkedStorage,
    [switch]$AssumePostgresRole,
    [Parameter(Mandatory)][ValidatePattern('^age1[a-z0-9]+$')][string]$Recipient,
    [ValidateRange(1,3650)][int]$RetentionDays=30
)
$ErrorActionPreference='Stop'
function Run([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if($LASTEXITCODE -ne 0){throw "$Program failed. The backup is incomplete."}
}
function ConnectBackupRole {
    $scriptLines=& supabase db dump "--remote=$ProjectRef" --dry-run
    if($LASTEXITCODE){throw 'Could not obtain the temporary Supabase database connection.'}
    $source=@{}
    foreach($line in $scriptLines){
        if($line -match '^export (PGHOST|PGPORT|PGUSER|PGPASSWORD|PGDATABASE)=(.*)$'){
            $source[$Matches[1]]=$Matches[2].Trim('"').Trim("'")
        }
    }
    $keys=@('PGHOST','PGPORT','PGUSER','PGPASSWORD','PGDATABASE')
    if($keys.Where({!$source.Contains($_)}).Count -ne 0 -or $source['PGHOST'] -notmatch '\.pooler\.supabase\.com$'){
        throw 'Unexpected temporary database connection.'
    }
    foreach($name in $keys){[Environment]::SetEnvironmentVariable($name,$source[$name],'Process')}
    $env:PGSSLMODE='require'
    $env:PGOPTIONS='-c default_transaction_read_only=on'
}
function ExportSource([string]$QueryFile,[string]$OutputFile) {
    $arguments=@('-X','-qAt','-v','ON_ERROR_STOP=1')
    if($AssumePostgresRole){$arguments+=@('-c','set role postgres')}
    Run psql ($arguments+@('-f',(Join-Path $PSScriptRoot $QueryFile),'-o',$OutputFile))
}
$repo=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$private=(Resolve-Path -LiteralPath $PrivateDirectory).Path
if($private -eq $repo -or $private.StartsWith($repo+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){
    throw 'Use a restricted directory outside the working tree.'
}
if([bool]$StorageRemote -eq [bool]$LinkedStorage){throw 'Choose a named Storage remote or the linked Supabase CLI.'}
foreach($tool in 'supabase','psql','tar','age','python'){Get-Command $tool -ErrorAction Stop | Out-Null}
if($StorageRemote){Get-Command rclone -ErrorAction Stop | Out-Null}
if(!$AssumePostgresRole -and !$env:PGSERVICE -and !($env:PGHOST -and $env:PGUSER -and $env:PGDATABASE -and $env:PGSSLMODE -in 'require','verify-ca','verify-full')){
    throw 'Select the read-only source using PGSERVICE or a TLS-protected PostgreSQL environment.'
}
$name='multicata-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[guid]::NewGuid().ToString('N').Substring(0,8)
$private=Join-Path $private "multicata-$ProjectRef"
if(!(Test-Path -LiteralPath $private)){New-Item -ItemType Directory -Path $private | Out-Null}
if((Get-Item -LiteralPath $private).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Choose a private local directory.'}
$acl=[Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true,$false)
$acl.SetAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    [Security.Principal.WindowsIdentity]::GetCurrent().User,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
$directory=[IO.DirectoryInfo]::new($private)
if($PSVersionTable.PSEdition -eq 'Core'){
    [IO.FileSystemAclExtensions]::SetAccessControl($directory,$acl)
} else {
    $directory.SetAccessControl($acl)
}
$lock=[IO.File]::Open((Join-Path $private 'backup.lock'),'OpenOrCreate','ReadWrite','None')
$stage=Join-Path $private $name
$completed=$false
$savedTemp=@{}
$savedConnection=@{}
try {
New-Item -ItemType Directory -Path $stage | Out-Null
$scratch=New-Item -ItemType Directory -Path (Join-Path $stage 'scratch')
foreach($variable in 'TEMP','TMP','TMPDIR'){
    $savedTemp[$variable]=[Environment]::GetEnvironmentVariable($variable,'Process')
    [Environment]::SetEnvironmentVariable($variable,$scratch.FullName,'Process')
}
$payload=New-Item -ItemType Directory -Path (Join-Path $stage 'payload')
$media=New-Item -ItemType Directory -Path (Join-Path $payload.FullName 'media')
Push-Location $repo
try {
    if($AssumePostgresRole){
        foreach($variable in 'PGHOST','PGPORT','PGUSER','PGPASSWORD','PGDATABASE','PGSSLMODE','PGOPTIONS'){
            $savedConnection[$variable]=[Environment]::GetEnvironmentVariable($variable,'Process')
        }
        ConnectBackupRole
    }
    ExportSource 'storage-inventory.sql' "$($payload.FullName)/storage.json"
    ExportSource 'recovery-checks.sql' "$($payload.FullName)/records.json"
    ExportSource 'managed-schema.sql' "$($payload.FullName)/managed-schema.sql"
    ExportSource 'article-image-owners.sql' "$($payload.FullName)/article-image-owners.sql"
    Run supabase @('db','dump',"--remote=$ProjectRef",'--role-only','-f',"$($payload.FullName)/roles.sql")
    Run supabase @('db','dump',"--remote=$ProjectRef",'-f',"$($payload.FullName)/schema.sql")
    Run supabase @('db','dump',"--remote=$ProjectRef",'--schema','supabase_migrations','-f',"$($payload.FullName)/history-schema.sql")
    Run supabase @('db','dump',"--remote=$ProjectRef",'--data-only','--use-copy','--schema','supabase_migrations','-f',"$($payload.FullName)/history-data.sql")
    # Re-upload Storage via the API. Its object metadata and the derived usage ledger
    # will be rebuilt from restored bytes. Bucket settings are part of the data dump.
    Run supabase @('db','dump',"--remote=$ProjectRef",'--data-only','--use-copy','-x','storage.objects,storage.prefixes,storage.s3_multipart_uploads,storage.s3_multipart_uploads_parts,storage.buckets_vectors,storage.vector_indexes,storage.s3_access_keys,auth.sessions,auth.refresh_tokens,auth.one_time_tokens,auth.flow_state,auth.mfa_challenges,auth.mfa_amr_claims,auth.saml_relay_states,mc_internal.media_usage','-f',"$($payload.FullName)/data.sql")
    foreach($table in 'auth.users','public.tracks','public.profiles','storage.buckets'){
        $names=$table.Split('.')
        $copyPattern='^COPY "?'+$names[0]+'"?\."?'+$names[1]+'"? '
        if(!(Select-String -Quiet -LiteralPath "$($payload.FullName)/data.sql" -Pattern $copyPattern)){
            throw "Required data section missing for $table. Inspect the CLI export in the private directory."
        }
    }
    $mediaArguments=@("$PSScriptRoot/media-cache.py","$($payload.FullName)/storage.json","$private/media-cache",$media.FullName)
    if($LinkedStorage){$mediaArguments+=@('--project-ref',$ProjectRef)}else{$mediaArguments+=$StorageRemote}
    Run python $mediaArguments
    # Each managed dump can rotate the temporary login. Establish a fresh one after media copy.
    if($AssumePostgresRole){ConnectBackupRole}
    ExportSource 'storage-inventory.sql' "$stage/after.json"
    Run python @("$PSScriptRoot/media-manifest.py",'compare',"$($payload.FullName)/storage.json","$stage/after.json")
    ExportSource 'recovery-checks.sql' "$stage/after-records.json"
    Run python @("$PSScriptRoot/media-manifest.py",'compare',"$($payload.FullName)/records.json","$stage/after-records.json")
    Run python @("$PSScriptRoot/media-manifest.py",'create',$media.FullName,"$($payload.FullName)/media.json",'--database-inventory',"$($payload.FullName)/storage.json")
    Copy-Item -LiteralPath 'supabase/config.toml','supabase/migrations','supabase/functions','supabase/templates' -Destination $payload.FullName -Recurse
    Copy-Item -LiteralPath "$PSScriptRoot/media-manifest.py" -Destination $payload.FullName
    Set-Content -LiteralPath "$($payload.FullName)/source-ref.txt" -Value $ProjectRef -Encoding ascii
    Run tar @('-cf',"$stage/payload.tar",'-C',$payload.FullName,'.')
    Run age @('-r',$Recipient,'-o',"$stage.age.partial","$stage/payload.tar")
    Move-Item -LiteralPath "$stage.age.partial" -Destination "$stage.age"
    Run python @("$PSScriptRoot/backup-sets.py",'seal',"$stage.age")
    Run python @("$PSScriptRoot/backup-sets.py",'prune',$private,'--days',"$RetentionDays")
    $completed=$true
    Write-Output "Encrypted backup: $stage.age"
} finally {Pop-Location}
} finally {
    try {
        foreach($variable in $savedTemp.Keys){
            [Environment]::SetEnvironmentVariable($variable,$savedTemp[$variable],'Process')
        }
        foreach($variable in $savedConnection.Keys){
            [Environment]::SetEnvironmentVariable($variable,$savedConnection[$variable],'Process')
        }
        # Delete only the uniquely named working set created by this invocation.
        if(Test-Path -LiteralPath $stage){
            $resolved=(Resolve-Path -LiteralPath $stage).Path
            if([IO.Path]::GetDirectoryName($resolved) -ne $private -or [IO.Path]::GetFileName($resolved) -ne $name){throw 'Unexpected staging location'}
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
        if(Test-Path -LiteralPath "$stage.age.partial"){Remove-Item -LiteralPath "$stage.age.partial" -Force}
        $result=if($completed){'success'}else{'failed'}
        Set-Content -LiteralPath "$private/last-run.txt" -Value "$(Get-Date -Format o) $name $result"
    } finally {$lock.Dispose()}
}
