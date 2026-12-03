# Default is an aggregate preview. Only expired unpublished staging paths are eligible.
[CmdletBinding()]
param([Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$StorageRemote,[switch]$Apply)
$ErrorActionPreference='Stop'
if(!$env:PGSERVICE){throw 'Select the matching protected PostgreSQL source service.'}
$keys=@(& psql -X -qAt -v ON_ERROR_STOP=1 -c "select name from storage.objects where bucket_id='media-staging' and created_at<now()-interval '24 hours' order by created_at limit 100")
if($LASTEXITCODE){throw 'Inventory failed'}
Write-Output ("Expired unpublished objects in this batch: "+$keys.Count)
if(!$Apply){return}
foreach($key in $keys){
    if($key -cnotmatch '^[a-f0-9-]{36}/(avatars/avatar-|community-images/|creator-music/)[a-f0-9-]{36}\.(jpg|png|mp3|wav|flac|m4a|ogg|oga|opus)$'){throw 'Unexpected staging key'}
    & rclone deletefile ($StorageRemote+':media-staging/'+$key) --retries 2 --low-level-retries 2 *> $null
    if($LASTEXITCODE){throw 'Staging object removal failed; review the matching remote'}
}
