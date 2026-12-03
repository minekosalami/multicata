begin;

-- The station may only be reopened by the database operator.
create table mc_radio.availability(singleton boolean primary key check(singleton), enabled boolean not null);
insert into mc_radio.availability values(true,true);
create table mc_radio.suspended_queue (like mc_radio.queue including defaults);
alter table mc_radio.suspended_queue add column suspended_at timestamptz not null default now();
revoke all on mc_radio.availability,mc_radio.suspended_queue from public,anon,authenticated;

alter function public.radio_can_edit() set schema mc_radio;
revoke all on function mc_radio.radio_can_edit() from public,anon,authenticated;
create function public.radio_can_edit() returns boolean language sql stable security definer set search_path='' as $$
 select enabled and mc_radio.radio_can_edit() from mc_radio.availability where singleton
$$;
revoke all on function public.radio_can_edit() from public;
grant execute on function public.radio_can_edit() to anon,authenticated;
-- Rebind the policy, whose dependency follows the original function OID.
alter policy radio_upload on storage.objects with check
 (bucket_id='radio-announcements' and public.radio_can_edit() and
  split_part(name,'/',1)=auth.uid()::text and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(wav|mp3|flac|m4a|ogg|oga|opus|webm)$');
alter policy radio_read_upload on storage.objects using (bucket_id='radio-announcements' and public.radio_can_edit());

alter function mc_radio.advance(timestamptz,boolean,bigint) rename to advance_active;
create function mc_radio.advance(horizon timestamptz,skip_current boolean default false,forced_queue bigint default null)
returns boolean language plpgsql set search_path='' as $$
begin
 if not (select enabled from mc_radio.availability where singleton) then return false; end if;
 return mc_radio.advance_active(horizon,skip_current,forced_queue);
end $$;
revoke all on function mc_radio.advance(timestamptz,boolean,bigint) from public,anon,authenticated;

alter function mc_radio.snapshot(boolean) rename to snapshot_active;
create function mc_radio.snapshot(detailed boolean) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(20945,1);
 if (select enabled from mc_radio.availability where singleton) then return mc_radio.snapshot_active(detailed); end if;
 return jsonb_build_object('disabled',true,'server_time',clock_timestamp(),'current',null,'round',null,
   'votes','[]'::jsonb,'scheduled','[]'::jsonb,'history','[]'::jsonb);
end $$;
revoke all on function mc_radio.snapshot(boolean) from public,anon,authenticated;
create or replace function public.radio_verify_object(object_path text) returns void language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(20945,1);
 if not (select enabled from mc_radio.availability where singleton) then raise exception 'Radio disabled'; end if;
 insert into mc_radio.verified values(object_path) on conflict do nothing;
end $$;

create function mc_radio.set_available(turn_on boolean) returns void language plpgsql security definer set search_path='' as $$
declare moment timestamptz; job bigint;
begin
 perform pg_advisory_xact_lock(20945,1);
 if turn_on is null then raise exception 'Choose true or false'; end if;
 if (select enabled from mc_radio.availability where singleton)=turn_on then return; end if;
 moment:=clock_timestamp();
 update mc_radio.availability set enabled=turn_on where singleton;
 update storage.buckets set public=turn_on where id='radio-announcements';
 if turn_on then
   -- Save all old unscheduled requests and elapsed schedules for explicit operator review.
   with held as (delete from mc_radio.queue where due is null or due<=moment returning *)
   insert into mc_radio.suspended_queue(id,asset,timing,due,position,suspended_at)
   select id,asset,timing,due,position,moment from held;
   update mc_radio.station set current_id=null,round_id=null,candidates='{}',held=null,manual=false where singleton;
   if to_regprocedure('cron.schedule(text,text,text)') is not null then
     perform cron.schedule('mc-radio-clock','* * * * *','select mc_radio.tick()');
   end if;
 else
   update mc_radio.history set ends=greatest(started,least(ends,moment))
     where id=(select current_id from mc_radio.station where singleton);
   if to_regclass('cron.job') is not null then
     for job in select jobid from cron.job where jobname='mc-radio-clock' loop perform cron.unschedule(job); end loop;
   end if;
 end if;
 update public.radio_updates set revision=revision+1 where id;
end $$;
revoke all on function mc_radio.set_available(boolean) from public,anon,authenticated;
select mc_radio.set_available(false);

commit;
