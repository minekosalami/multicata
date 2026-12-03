begin;

create type public.music_genre as enum ('Alternative','Pop','Rap','Instrumental','Other');
create table public.releases (
 id uuid primary key, creator uuid not null references auth.users on delete cascade,
 title text not null check(length(trim(title)) between 1 and 150), description text not null check(length(description)<=3000),
 genre public.music_genre not null, cover text, published_at timestamptz not null default now(), revision integer not null default 1,
 unique(id,creator)
);
create index releases_recent on public.releases(published_at desc,id);
alter table public.tracks add column release_id uuid, add column position integer,
 add column description text check(length(description)<=2000), add column genre public.music_genre,
 add constraint release_owner foreign key(release_id,user_id) references public.releases(id,creator) on delete cascade;
create index track_release_order on public.tracks(release_id,position);
alter table public.releases enable row level security;
revoke all on public.releases from public,anon,authenticated;
grant select on public.releases to anon,authenticated;
create policy visible_release on public.releases for select using(public.mc_available(creator));
create policy visible_tracks on public.tracks as restrictive for select using(public.mc_available(user_id));
-- Preserve existing standalone artwork and liner notes when a song leaves a release.
create table mc_internal.prior_track_details(track uuid primary key references public.tracks on delete cascade,art text,release_name text);
create table public.creator_drafts (
 id uuid primary key, owner uuid not null default auth.uid() references auth.users on delete cascade,
 kind text not null check(kind in ('post','release')), content jsonb not null check(jsonb_typeof(content)='object' and octet_length(content::text)<=262144),
 updated_at timestamptz not null default now()
);
alter table public.creator_drafts enable row level security;
revoke all on public.creator_drafts from public,anon,authenticated;
grant select,delete,insert(id,kind,content),update(content,updated_at) on public.creator_drafts to authenticated;
create policy private_drafts on public.creator_drafts for all to authenticated using(owner=auth.uid()) with check(owner=auth.uid());
create index creator_drafts_owner on public.creator_drafts(owner,kind,updated_at desc);
create trigger draft_budget after insert or update on public.creator_drafts for each row execute function public.mc_limit('150');

create function public.release_type(songs bigint) returns text language sql immutable as $$
 select case when songs<=2 then 'Single' when songs<=5 then 'EP' else 'Album' end
$$;
create view public.release_cards with (security_invoker=true) as
 select r.*, p.username, count(t.id)::int song_count, public.release_type(count(t.id)) classification,
 case when count(t.duration_seconds)=count(t.id) then sum(t.duration_seconds) end seconds
 from public.releases r join public.tracks t on t.release_id=r.id
 left join lateral(select username from public.profiles where user_id=r.creator order by username nulls last,id limit 1)p on true
 group by r.id,p.username;
grant select on public.release_cards to anon,authenticated;

-- Detach recordings before removing any release metadata. Restore legacy covers and
-- keep the shared cover for recordings first published as part of this release.
create function mc_internal.detach_release_songs(target uuid, keep_ids uuid[]) returns void
language plpgsql set search_path='' as $$ begin
 update public.tracks t set release_id=null,position=null,
 art_path=case when exists(select from mc_internal.prior_track_details where track=t.id)
 then (select art from mc_internal.prior_track_details where track=t.id) else t.art_path end,
 release_name=(select p.release_name from mc_internal.prior_track_details p where track=t.id)
 where t.release_id=target and not(t.id=any(keep_ids));
 delete from mc_internal.prior_track_details p using public.tracks t
 where t.id=p.track and t.user_id=auth.uid() and t.release_id is null;
end $$;
revoke all on function mc_internal.detach_release_songs(uuid,uuid[]) from public,anon,authenticated;

create function public.ungroup_release(target uuid,expected integer) returns void
language plpgsql security definer set search_path='' as $$ begin
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,44));
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,41));
 perform 1 from public.releases where id=target and creator=auth.uid() and revision=expected for update;
 if not found then raise exception 'Release changed or unavailable. Reopen the editor.';end if;
 perform mc_internal.detach_release_songs(target,'{}');
 delete from public.releases where id=target;
 delete from public.creator_drafts where id=target and owner=auth.uid() and kind='release';
end $$;
revoke all on function public.ungroup_release(uuid,integer) from public,anon;
grant execute on function public.ungroup_release(uuid,integer) to authenticated;

create function public.publish_release(target uuid, expected integer, details jsonb, songs jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); old public.releases; song jsonb; seq int:=0; track_id uuid; row_track public.tracks;
 cover_key text:=nullif(details->>'cover',''); category public.music_genre:=(details->>'genre')::public.music_genre; members uuid[]:='{}';
begin
 if me is null or target is null or jsonb_typeof(songs) is distinct from 'array' or jsonb_array_length(songs) not between 1 and 100
 or octet_length(songs::text)>350000 then raise exception 'Choose 1 to 100 songs.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(me::text,44));
 perform pg_advisory_xact_lock(hashtextextended(me::text,41));
 if cover_key is not null and (split_part(cover_key,'/',1)<>me::text or not exists(select from storage.objects where bucket_id='community-images' and name=cover_key)) then raise exception 'Cover is unavailable.'; end if;
 select * into old from public.releases where id=target for update;
 if found then
  if old.creator<>me or old.revision is distinct from expected then raise exception 'Release changed or is unavailable. Reopen the editor.'; end if;
  update public.releases set title=trim(details->>'title'),description=coalesce(details->>'description',''),genre=category,cover=cover_key,revision=revision+1 where id=target;
 else
  if expected is distinct from 0 then raise exception 'Release unavailable.';end if;
  insert into public.releases(id,creator,title,description,genre,cover) values(target,me,trim(details->>'title'),coalesce(details->>'description',''),category,cover_key);
 end if;
 for song in select value from jsonb_array_elements(songs) loop
  seq:=seq+1; track_id:=(song->>'id')::uuid;
  if track_id=any(members) or track_id is null then raise exception 'Choose each song once.';end if;
  members:=array_append(members,track_id);
  select * into row_track from public.tracks where id=track_id for update;
  if found then
   if row_track.user_id<>me or (row_track.release_id is not null and row_track.release_id<>target) or
    (song ? 'audio_path' and song->>'audio_path' is distinct from row_track.audio_path) then raise exception 'Song is already assigned or unavailable.';end if;
   if row_track.release_id is null then insert into mc_internal.prior_track_details values(track_id,row_track.art_path,row_track.release_name) on conflict do nothing;end if;
  else
   if split_part(song->>'audio_path','/',1) is distinct from me::text or not exists(select from storage.objects where bucket_id='creator-music' and name=song->>'audio_path')
    or (song->>'seconds')::numeric not between 1 and 604800 or song->>'seconds' is null then raise exception 'Upload a verified recording for each new song.';end if;
   insert into public.tracks(id,user_id,title,audio_path,duration_seconds) values(track_id,me,trim(song->>'title'),song->>'audio_path',(song->>'seconds')::numeric);
  end if;
  update public.tracks set title=trim(song->>'title'),credits=nullif(song->>'credits',''),description=nullif(song->>'description',''),position=seq,release_id=target,
   release_name=trim(details->>'title'),genre=category,art_path=cover_key where id=track_id;
 end loop;
 perform mc_internal.detach_release_songs(target,members);
 delete from public.creator_drafts where id=target and owner=me and kind='release';
 return target;
end $$;
create function public.edit_song(target uuid,new_title text,new_description text,new_credits text,new_genre public.music_genre) returns void
language plpgsql security definer set search_path='' as $$ begin
 update public.tracks set title=trim(new_title),description=new_description,credits=new_credits,genre=new_genre where id=target and user_id=auth.uid() and release_id is null and new_genre is not null;
 if not found then raise exception 'Open the release editor to edit a grouped song.';end if;
end $$;
create function public.save_release(target uuid) returns void language sql security invoker set search_path='' as $$
 insert into public.music_favorites(record_id) select id from public.tracks where release_id=target on conflict do nothing
$$;
revoke all on function public.publish_release(uuid,integer,jsonb,jsonb), public.edit_song(uuid,text,text,text,public.music_genre),public.save_release(uuid) from public,anon;
grant execute on function public.publish_release(uuid,integer,jsonb,jsonb), public.edit_song(uuid,text,text,text,public.music_genre),public.save_release(uuid) to authenticated;
-- All browser publication goes through the atomic metadata operation.
create policy require_release_editor on public.tracks as restrictive for insert to authenticated with check(false);

create function public.release_songs(target uuid) returns setof jsonb language sql stable security invoker set search_path='' as $$
 select to_jsonb(m)||jsonb_build_object('description',t.description,'seconds',t.duration_seconds)
 from public.tracks t cross join lateral public.music_page('recent',0,1,t.id) m where t.release_id=target order by t.position
$$;

-- One bulk save is charged as one operation with a separate bounded release budget.
drop trigger favorite_budget on public.music_favorites;
create trigger favorite_budget after insert on public.music_favorites for each row
 when (auth.uid() is not null and current_user='authenticated') execute function public.mc_limit('90');
create or replace function public.save_release(target uuid) returns void language plpgsql security definer set search_path='' as $$
declare used int;begin
 if auth.uid() is null or not exists(select from public.releases where id=target and public.mc_available(creator)) then raise exception 'Release unavailable';end if;
 insert into public.community_limits as l(owner,action,minute,n) values(auth.uid(),'save_release',date_trunc('minute',now()),1)
 on conflict(owner,action) do update set minute=excluded.minute,n=case when l.minute=excluded.minute then l.n+1 else 1 end returning n into used;
 if used>10 then raise exception 'Please wait a minute before trying again.';end if;
 insert into public.music_favorites(owner,record_id) select auth.uid(),id from public.tracks where release_id=target on conflict do nothing;
end $$;
create trigger release_budget after insert or update on public.releases for each row when(auth.uid() is not null) execute function public.mc_limit('20');

create function mc_internal.sync_recording_metadata() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update mc_radio.assets set title=new.title,art=new.art_path where music=new.id and provider='catalog';
 return new;
end $$;
create trigger release_recording_metadata after update of title,art_path on public.tracks for each row
 when(old.title is distinct from new.title or old.art_path is distinct from new.art_path) execute function mc_internal.sync_recording_metadata();

commit;
