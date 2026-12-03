# Optional point-in-time inspection. No polling or media transfers.
[CmdletBinding()]
param([decimal]$CachedGB=-1,[decimal]$UncachedGB=-1,[decimal]$DatabaseMB=-1,
      [decimal]$StorageMB=-1,[int]$PeakConnections=-1,[double[]]$Thresholds=@(70,85,95),
      [ValidateRange(1,10000)][int]$UploadWarning=100,[ValidateRange(1,2147483647)][int]$RequestWarning=5000,
      [switch]$InspectProject,
      [ValidatePattern('^[a-z0-9]{20}$')][string]$ProjectRef='ncmizvdipzjwiknslohn')
$ErrorActionPreference='Stop'
function Measure-Usage($Metric,$Used,$Limit,$Source){
    if($Used -lt 0){return}
    $percent=[math]::Round(100*$Used/$Limit,2)
    $crossed=@($Thresholds | Where-Object {$percent -ge $_} | Sort-Object)
    $level=if($crossed.Count){'above '+$crossed[-1]+'%'}else{'below thresholds'}
    [pscustomobject]@{Metric=$Metric;Used=$Used;Allowance=$Limit;Percent=$percent;Level=$level;Source=$Source}
}
if($Thresholds.Count -eq 0 -or @($Thresholds | Where-Object {$_ -le 0 -or $_ -gt 100}).Count){throw 'Thresholds must be percentages above zero through 100.'}
Measure-Usage 'Cached egress GB' $CachedGB 5 'Dashboard input'
Measure-Usage 'Uncached egress GB' $UncachedGB 5 'Dashboard input'
Measure-Usage 'Database MB' $DatabaseMB 500 'Dashboard input'
Measure-Usage 'Storage MB' $StorageMB 1000 'Dashboard input'
Measure-Usage 'Peak Realtime connections' $PeakConnections 200 'Dashboard input'
if($InspectProject){
    $cli=Get-Command supabase -ErrorAction SilentlyContinue
    if(!$cli){$cli=Get-Command "$PSScriptRoot/../node_modules/.bin/supabase.cmd"}
    $output=& $cli db query "--remote=$ProjectRef" --read-only -f "$PSScriptRoot/usage.sql" -o json
    if($LASTEXITCODE){throw 'Usage metadata query failed'}
    $json=$output -join "`n" | ConvertFrom-Json
    $rows=if($null -ne $json.rows){$json.rows}else{$json}
    $row=@($rows)[0]
    if($null -eq $row.database_bytes){throw 'No database metrics returned'}
    Measure-Usage 'Database MB' ($row.database_bytes/1000000) 500 'Database-size estimate'
    Measure-Usage 'Storage MB' ($row.stored_object_bytes/1000000) 1000 'Object metadata estimate'
    if($row.surviving_uploads_24h -ge $UploadWarning){Write-Warning "Surviving upload count crossed $UploadWarning in 24h"}
    if($row.clock_failures_24h -gt 0){Write-Warning 'Radio clock reported a failed scheduled run'}
    Write-Information "Surviving uploads in 24h $($row.surviving_uploads_24h), clock failures $($row.clock_failures_24h), last success $($row.last_successful_clock)" -InformationAction Continue
    $traffic=& $cli logs "--remote=$ProjectRef" --since 24h --file "$PSScriptRoot/traffic.sql" --output-format json
    if($LASTEXITCODE){throw 'Aggregate traffic query failed'}
    $categories=$traffic -join "`n" | ConvertFrom-Json
    $count=($categories | Measure-Object requests -Sum).Sum
    if($count -ge $RequestWarning){Write-Warning "Storage GET requests reached $count in 24h (threshold $RequestWarning)"}
    $categories
}
