-- Counts only. Advertised response lengths can exceed actual delivered bytes.
select multiIf(position(log_attributes['request.path'],'radio-streams-v1/')>0,'radio copies',
 position(log_attributes['request.path'],'creator-music/')>0,'original audio',
 position(log_attributes['request.path'],'radio-announcements/')>0,'announcements',
 position(log_attributes['request.path'],'avatars/')>0,'avatars',
 position(log_attributes['request.path'],'community-images/')>0,'artwork','other storage') as category,
 count() as requests, countIf(log_attributes['response.headers.cf_cache_status']='HIT') as cache_hits,
 countIf(log_attributes['response.status_code']='206') as partial_responses,
 sum(toUInt64OrZero(log_attributes['response.headers.content_length'])) as advertised_bytes
from logs where source='edge_logs' and startsWith(log_attributes['request.path'],'/storage/v1/')
 and log_attributes['request.method']='GET'
group by category order by advertised_bytes desc limit 6
