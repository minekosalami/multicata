-- Current surviving bytes only. Deleted objects and historical versions are unknown.
with bounds as (select date_trunc('month',now() at time zone 'UTC') at time zone 'UTC' as start_at,now() as measured),
objects as (select created_at,updated_at, (metadata->>'size')::bigint as bytes from storage.objects)
select count(*) as objects, count(*) filter(where bytes is null) as missing_sizes,
 sum(bytes) as live_bytes, min(created_at)::date as earliest_survivor,
 sum(bytes) filter(where created_at>=measured-interval '48 hours') as bytes_new_48h,
 round(sum(bytes*extract(epoch from (measured-greatest(created_at,start_at))))/3600/1e9,3) as surviving_gb_hours,
 count(*) filter(where updated_at>created_at+interval '1 minute') as possibly_changed
from objects cross join bounds;
