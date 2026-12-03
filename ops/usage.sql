select pg_database_size(current_database()) as database_bytes,
 coalesce(sum((metadata->>'size')::bigint),0) as stored_object_bytes,
 count(*) filter(where created_at >= now()-interval '24 hours') as surviving_uploads_24h,
 (select count(*) from cron.job_run_details r join cron.job j using(jobid)
  where j.jobname='mc-radio-clock' and r.start_time>=now()-interval '24 hours' and r.status='failed') as clock_failures_24h,
 (select max(r.end_time) from cron.job_run_details r join cron.job j using(jobid)
  where j.jobname='mc-radio-clock' and r.status='succeeded') as last_successful_clock
from storage.objects;
