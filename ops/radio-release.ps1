# Prepare the static mirror and show the matching owner-only SQL; no remote connection.
[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('enabled','disabled')][string]$State)
$enabled=if($State -eq 'enabled'){'true'}else{'false'}
$path=Join-Path $PSScriptRoot '../js/radio-availability.js'
$source=[IO.File]::ReadAllText($path)
$pattern='(?m)^export const radioEnabled = (?:true|false);$'
if([regex]::Matches($source.Replace("`r",""),$pattern).Count -ne 1){throw 'Unexpected radio setting format'}
$updated=[regex]::Replace($source.Replace("`r",""),$pattern,"export const radioEnabled = $enabled;")
if($updated -ne $source.Replace("`r","")){[IO.File]::WriteAllText($path,$updated,[Text.UTF8Encoding]::new($false))}
Write-Output "Local release setting: $State"
Write-Output "Matching database operator command: select mc_radio.set_available($enabled);"
