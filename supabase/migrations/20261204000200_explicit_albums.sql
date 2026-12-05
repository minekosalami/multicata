begin;

alter table public.releases
 add column release_format text check (release_format='Album'),
 add column moved_to_track uuid references public.tracks(id) on delete set null;
create index releases_moved_track on public.releases(moved_to_track) where moved_to_track is not null;

create or replace view public.release_cards with (security_invoker=true) as
 select r.id,r.creator,r.title,r.description,r.genre,r.cover,r.published_at,r.revision, p.username,
 count(t.id)::int song_count, coalesce(r.release_format,public.release_type(count(t.id))) classification,
 case when count(t.duration_seconds)=count(t.id) then sum(t.duration_seconds) end seconds
 from public.releases r join public.tracks t on t.release_id=r.id
 left join lateral(select username from public.profiles where user_id=r.creator order by username nulls last,id limit 1)p on true
 group by r.id,p.username;

create or replace function public.publish_release(target uuid, expected integer, details jsonb, songs jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); old public.releases; prior public.releases; song jsonb; seq int:=0; track_id uuid; row_track public.tracks;
 cover_key text:=nullif(details->>'cover',''); category public.music_genre:=(details->>'genre')::public.music_genre; members uuid[]:='{}';
 release_kind text:=details->>'release_format';
begin
 if me is null or target is null or jsonb_typeof(songs) is distinct from 'array' or jsonb_array_length(songs) not between 1 and 100
 or octet_length(songs::text)>350000 then raise exception 'Choose 1 to 100 songs.'; end if;
 if release_kind is not null and release_kind <> 'Album' then raise exception 'Invalid release format.';end if;
 perform pg_advisory_xact_lock(hashtextextended(me::text,44));
 perform pg_advisory_xact_lock(hashtextextended(me::text,41));
 if cover_key is not null and (split_part(cover_key,'/',1)<>me::text or not exists(select from storage.objects where bucket_id='community-images' and name=cover_key)) then raise exception 'Cover is unavailable.'; end if;
 select * into old from public.releases where id=target for update;
 if found then
  if old.creator<>me or old.moved_to_track is not null or old.revision is distinct from expected then raise exception 'Release changed or is unavailable. Reopen the editor.'; end if;
  release_kind:=coalesce(release_kind,old.release_format);
  update public.releases set release_format=release_kind,title=trim(details->>'title'),description=coalesce(details->>'description',''),genre=category,cover=cover_key,revision=revision+1 where id=target;
 else
  if expected is distinct from 0 then raise exception 'Release unavailable.';end if;
  insert into public.releases(id,creator,title,description,genre,cover,release_format) values(target,me,trim(details->>'title'),coalesce(details->>'description',''),category,cover_key,release_kind);
 end if;
 if release_kind='Album' and jsonb_array_length(songs)<2 then raise exception 'Add at least two songs to create an album.';end if;
 for song in select value from jsonb_array_elements(songs) loop
  seq:=seq+1; track_id:=(song->>'id')::uuid;
  if track_id=any(members) or track_id is null then raise exception 'Choose each song once.';end if;
  members:=array_append(members,track_id);
  select * into row_track from public.tracks where id=track_id for update;
  if found then
   if row_track.user_id<>me or (song ? 'audio_path' and song->>'audio_path' is distinct from row_track.audio_path)
   then raise exception 'Song is already assigned or unavailable.';end if;
   if row_track.release_id is null then
    insert into mc_internal.prior_track_details values(track_id,row_track.art_path,row_track.release_name) on conflict do nothing;
   elsif row_track.release_id<>target then
    select * into prior from public.releases where id=row_track.release_id and creator=me for update;
    if release_kind is distinct from 'Album' or prior.id is null or prior.release_format='Album' or prior.moved_to_track is not null
       or exists(select 1 from public.tracks where release_id=prior.id and id<>track_id) then
     raise exception 'That song is already part of another release.';
    end if;
    insert into mc_internal.prior_track_details values(track_id,row_track.art_path,row_track.release_name) on conflict do nothing;
    update public.releases set moved_to_track=track_id,revision=revision+1 where id=prior.id;
   end if;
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

create or replace function public.artist_discography(artist_id uuid, start_at integer default 0)
returns table (id uuid, title text, classification text, song_count integer,
              art text, audio_path text, credits text, release_id uuid, release_name text)
language sql stable security invoker set search_path='' as $$
 with releases as materialized (
   select r.id,r.title,r.classification,r.song_count,r.cover,r.published_at
   from public.release_cards r where r.creator=artist_id
 ), items as (
   select r.id,r.title,r.classification,r.song_count,r.cover as art,null::text as audio_path,
          null::text as credits,r.id as release_id,r.title as release_name,0 as tier,r.published_at as added
   from releases r where r.classification in ('Album','EP')
   union all
   select t.id,t.title,'Single',1,t.art_path,t.audio_path,t.credits,t.release_id,t.release_name,1,t.created_at
   from public.tracks t left join releases r on r.id=t.release_id
   where t.user_id=artist_id and (t.release_id is null or r.classification='Single')
 )
 select id,title,classification,song_count,art,audio_path,credits,release_id,release_name
 from items order by tier,added desc,id limit 25 offset greatest(0,start_at)
$$;

create or replace function public.release_liner_notes(recording uuid, start_at integer default 0)
returns table(id uuid,title text,author uuid,published_at timestamptz,excerpt text,featured boolean,revision integer,topic text,series text)
language sql stable security invoker set search_path='' as $$
 select a.id,a.title,a.author,a.published_at,coalesce(nullif(a.summary,''),a.excerpt),a.featured,a.revision,a.topic,a.series
 from public.articles a where a.published and exists(
 select from public.tracks t join public.tracks source on source.id=recording
 where t.user_id=source.user_id and (
 (source.release_id is not null and t.release_id=source.release_id)
 or (source.release_id is null and t.release_id is null and t.release_name=source.release_name and coalesce(source.release_name,'')<>'')
 )
 and strpos(a.body,'[track:'||t.id::text||']')>0)
 order by a.published_at desc,a.id limit 13 offset greatest(start_at,0)
$$;

commit;
