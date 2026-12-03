# Restore an already decrypted MultiCata backup into a fresh loopback Supabase stack.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Payload,
    [ValidateRange(1024,65535)][int]$DatabasePort=54322,
    [ValidateRange(1024,65535)][int]$GatewayPort=54321,
    [ValidatePattern('^[a-z_][a-z0-9_]*$')][string]$DatabaseUser='postgres'
)
$ErrorActionPreference='Stop'
$backup=(Resolve-Path -LiteralPath $Payload).Path
foreach($tool in 'psql','rclone','python'){Get-Command $tool -ErrorAction Stop | Out-Null}
foreach($file in 'roles.sql','schema.sql','data.sql','history-schema.sql','history-data.sql','managed-schema.sql','media.json','storage.json','source-ref.txt'){
    if(!(Test-Path -LiteralPath (Join-Path $backup $file) -PathType Leaf)){throw "Missing backup component $file"}
}
if(!$env:AWS_ACCESS_KEY_ID -or !$env:AWS_SECRET_ACCESS_KEY){throw 'Select the disposable local S3 credentials before restoring.'}
function Run([string]$Program,[string[]]$Arguments){
    & $Program @Arguments
    if($LASTEXITCODE -ne 0){throw "$Program failed. Keep the isolated target offline."}
}
$pg=@('-X','-w','-h','127.0.0.1','-p',"$DatabasePort",'-U',$DatabaseUser,'-d','postgres','-v','ON_ERROR_STOP=1')
$s3=@('--s3-provider','Other','--s3-env-auth','--s3-region','local','--s3-endpoint',"http://127.0.0.1:$GatewayPort/storage/v1/s3")
$fresh=& psql @pg -qAt -c "select to_regclass('public.profiles') is null and not exists(select from auth.users) and not exists(select from storage.buckets) and not exists(select from storage.objects)"
if($LASTEXITCODE -ne 0 -or $fresh -ne 't'){throw 'Recovery requires a newly initialized empty local Supabase stack.'}
Push-Location $backup
try {
    Run python @("$PSScriptRoot/media-manifest.py",'verify','media','media.json','--database-inventory','storage.json')
    Run psql ($pg+@('--single-transaction','-f','roles.sql','-f','schema.sql','-c','set session_replication_role=replica','-f','data.sql'))
    $history=& psql @pg -qAt -c "select to_regclass('supabase_migrations.schema_migrations') is not null"
    if($LASTEXITCODE -ne 0){throw 'Could not check migration history.'}
    if($history -eq 't'){
        $empty=& psql @pg -qAt -c 'select not exists(select from supabase_migrations.schema_migrations)'
        if($LASTEXITCODE -ne 0 -or $empty -ne 't'){throw 'Target migration history must be empty.'}
        Run psql ($pg+@('--single-transaction','-f','history-data.sql'))
    } else {
        Run psql ($pg+@('--single-transaction','-f','history-schema.sql','-f','history-data.sql'))
    }
    # A newer CLI can include user triggers on managed tables in the schema dump.
    Run psql ($pg+@('-c','drop trigger if exists account_multicata_media on storage.objects'))
    Run psql ($pg+@('-c','drop trigger if exists reserve_upload_key on storage.objects'))
    Run psql ($pg+@('-c','drop trigger if exists protect_erasure on storage.objects; drop trigger if exists member_write_guard on storage.objects'))
    $owners=Join-Path $backup ('mc-restore-owners-'+[guid]::NewGuid()+'.sql')
    $limits=Join-Path $backup ('mc-restore-bucket-limits-'+[guid]::NewGuid()+'.sql')
    $capture=@"
select format('update storage.buckets set allowed_mime_types=%L::text[], file_size_limit=%L::bigint where id=%L;',
              allowed_mime_types,file_size_limit,id)
from storage.buckets order by id
"@
    Run psql ($pg+@('-qAt','-c',$capture,'-o',$limits))
    try {
        # Existing originals can predate the current upload restrictions.
        Run psql ($pg+@('-c','update storage.buckets set allowed_mime_types=null, file_size_limit=null'))
        Run python @("$PSScriptRoot/restore-media.py",'storage.json','media',"$GatewayPort",'--ownership-sql',$owners)
    } finally {
        Run psql ($pg+@('--single-transaction','-f',$limits))
    }
    Run psql ($pg+@('--single-transaction','-f',$owners))
    Run rclone (@('check','media',':s3:','--download','--checkers','2')+$s3)
    # The object inventory is private even on a disposable target. Keep it inside the protected backup folder.
    $receipt=Join-Path $backup ('mc-recovery-'+[guid]::NewGuid()+'.json')
    Run psql ($pg+@('-qAt','-f',"$PSScriptRoot/storage-inventory.sql",'-o',$receipt))
    Run python @("$PSScriptRoot/media-manifest.py",'verify','media','media.json','--database-inventory',$receipt,'--source-inventory','storage.json')
    $accounting=& psql @pg -qAt -c "select to_regclass('mc_internal.article_media_owners') is not null"
    if($LASTEXITCODE -ne 0){throw 'Could not verify the restored accounting schema.'}
    $finish=@('--single-transaction')
    if($accounting -eq 't'){$finish+=@('-f','article-image-owners.sql')}
    Run psql ($pg+$finish+@('-f',"$PSScriptRoot/rebuild-usage.sql",'-f','managed-schema.sql'))
    if(Test-Path -LiteralPath 'records.json'){
        Run psql ($pg+@('-qAt','-f',"$PSScriptRoot/recovery-checks.sql",'-o',"$receipt.records"))
        Run python @("$PSScriptRoot/media-manifest.py",'compare','records.json',"$receipt.records")
    }
    Write-Output 'Local SQL and media restore finished. Test sign-in, privacy, artwork, original audio and radio before accepting this recovery point.'
} finally {Pop-Location}
