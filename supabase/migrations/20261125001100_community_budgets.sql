begin;

-- Successful operations consume the counter in the same transaction as their row.
-- AFTER triggers count the effective operation once, including an UPSERT conflict.
create trigger chat_budget after insert on public.messages
for each row when (auth.uid() is not null) execute function public.mc_limit('30');
create trigger post_budget after insert on public.posts
for each row when (auth.uid() is not null) execute function public.mc_limit('8');
create trigger article_budget after insert or update on public.articles
for each row when (auth.uid() is not null) execute function public.mc_limit('30');
create trigger writing_vote_budget after insert or update on public.writing_votes
for each row execute function public.mc_limit('90');
drop trigger vote_limit on public.music_votes;
create trigger vote_limit after insert or update on public.music_votes
for each row execute function public.mc_limit('90');
create trigger radio_vote_budget after insert or update on mc_radio.votes
for each row execute function public.mc_limit('30');
create trigger writing_report_budget after insert on public.writing_reports
for each row execute function public.mc_limit('12');
create trigger message_report_budget after insert on public.message_reports
for each row execute function public.mc_limit('12');

-- Validate future writes without rewriting old community history.
alter table public.messages add constraint chat_body_length
check (message is not null and char_length(trim(message)) between 1 and 500) not valid;
alter table public.posts add constraint post_body_length
check (char_length(content)<=1000) not valid;

-- Selecting the same ballot twice should not notify every connected listener.
create or replace function public.radio_vote(ballot uuid, choice uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(20945,1);
 if not mc_radio.advance(clock_timestamp()) then raise exception 'Station is catching up';end if;
 if auth.uid() is null or not exists(select from mc_radio.station where round_id=ballot and not manual and choice=any(candidates))
 or not exists(select from mc_radio.assets where id=choice and approved) then raise exception 'Voting round closed or choice unavailable'; end if;
 insert into mc_radio.votes as v values(ballot,auth.uid(),choice)
 on conflict(round_id,member) do update set asset=excluded.asset where v.asset<>excluded.asset;
 if found then update public.radio_updates set revision=revision+1 where id; end if;
end $$;

-- Only this application-owned ledger is written by the accounting trigger.
-- Include files uploaded before this migration, including former/replaced artwork.
create table mc_internal.media_usage (
 member uuid primary key, bytes bigint not null check(bytes>=0), objects bigint not null check(objects>=0),
 upload_minute timestamptz, uploads integer not null default 0
);
alter table mc_internal.media_usage enable row level security;
revoke all on mc_internal.media_usage from public,anon,authenticated;
-- Remember the author for old/admin-restored article images that carry no provider owner.
create table mc_internal.article_media_owners(name text primary key, member uuid not null);
alter table mc_internal.article_media_owners enable row level security;
revoke all on mc_internal.article_media_owners from public,anon,authenticated;
create function mc_internal.media_member(bucket text, object_name text, object_owner text) returns uuid
language sql stable security definer set search_path='' as $$
 select case
 when bucket not in ('creator-music','article-images','post-images','community-images','avatars','radio-announcements') then null
 when object_owner ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then object_owner::uuid
 when bucket='article-images' then coalesce((select m.member from mc_internal.article_media_owners m where m.name=object_name),
   (select a.author from public.articles a where a.id::text=split_part(object_name,'/',1)))
 when split_part(object_name,'/',1) ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then split_part(object_name,'/',1)::uuid
 end
$$;
create function mc_internal.media_bytes(bucket text, meta jsonb) returns bigint
language sql immutable set search_path='' as $$
 select case when meta->>'size' ~ '^[0-9]{1,18}$' then (meta->>'size')::bigint
 when bucket in ('creator-music','radio-announcements') then 52428800 else 5242880 end
$$;
-- Serialize the initial inventory with object finalization.
lock table storage.objects in share row exclusive mode;
insert into mc_internal.article_media_owners
select o.name,a.author from storage.objects o join public.articles a on a.id::text=split_part(o.name,'/',1)
where o.bucket_id='article-images' and o.owner_id is null;
insert into mc_internal.media_usage(member,bytes,objects)
select member,sum(size),count(*) from (
 select mc_internal.media_member(bucket_id,name,owner_id) member,mc_internal.media_bytes(bucket_id,metadata) size
 from storage.objects
) files where member is not null group by member;
create function mc_internal.account_media() returns trigger language plpgsql security definer set search_path='' as $$
declare previous uuid; recipient uuid; old_size bigint:=0; new_size bigint:=0; used mc_internal.media_usage;
 minute_start timestamptz:=date_trunc('minute',clock_timestamp());
 new_upload integer:=case when tg_op='INSERT' then 1 else 0 end;
begin
 if tg_op<>'INSERT' then
  previous:=mc_internal.media_member(old.bucket_id,old.name,old.owner_id);
  old_size:=mc_internal.media_bytes(old.bucket_id,old.metadata);
 end if;
 if tg_op<>'DELETE' then
  recipient:=mc_internal.media_member(new.bucket_id,new.name,new.owner_id);
  new_size:=mc_internal.media_bytes(new.bucket_id,new.metadata);
 end if;
 if tg_op<>'INSERT' and old.bucket_id='article-images' then
  delete from mc_internal.article_media_owners where name=old.name;
 end if;
 if tg_op<>'DELETE' and new.bucket_id='article-images' and new.owner_id is null and recipient is not null then
  insert into mc_internal.article_media_owners values(new.name,recipient)
  on conflict(name) do update set member=excluded.member;
 end if;
 if previous is not distinct from recipient and old_size=new_size and tg_op='UPDATE' then return null; end if;
 if previous is not null then
  update mc_internal.media_usage set bytes=bytes-old_size,objects=objects-1 where member=previous;
 end if;
 if recipient is not null then
  insert into mc_internal.media_usage as u (member,bytes,objects,upload_minute,uploads)
  values(recipient,new_size,1,minute_start,new_upload)
  on conflict(member) do update set bytes=u.bytes+excluded.bytes,objects=u.objects+1,
  uploads=(case when u.upload_minute=minute_start then u.uploads else 0 end)+new_upload, upload_minute=minute_start
  returning * into used;
  if new_upload=1 and used.uploads>30 then raise exception 'Please wait a minute before uploading more files.'; end if;
  if (used.bytes>1073741824 and (previous is distinct from recipient or new_size>old_size))
    or (used.objects>1000 and previous is distinct from recipient) then
   raise exception 'Media storage limit reached (1 GiB or 1000 files per member).';
  end if;
 end if;
 return null;
end $$;
revoke all on function mc_internal.media_member(text,text,text),mc_internal.media_bytes(text,jsonb),
mc_internal.account_media() from public,anon,authenticated;
create trigger account_multicata_media after insert or delete or update of bucket_id,name,owner_id,metadata on storage.objects
for each row execute function mc_internal.account_media();

-- Keep the acting account and resulting revision even after an article is removed.
create table mc_internal.feature_events (
 id bigint generated always as identity primary key, changed_at timestamptz not null default now(),
 actor uuid, article uuid not null, revision integer not null, featured boolean not null
);
alter table mc_internal.feature_events enable row level security;
revoke all on mc_internal.feature_events from public,anon,authenticated;
create function mc_internal.record_feature_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into mc_internal.feature_events(actor,article,revision,featured) values(auth.uid(),new.id,new.revision,new.featured);
 return null;
end $$;
revoke all on function mc_internal.record_feature_event() from public,anon,authenticated;
create trigger feature_change_audit after update on public.articles
for each row when(old.featured is distinct from new.featured) execute function mc_internal.record_feature_event();

commit;
