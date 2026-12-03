begin;

-- Page by displayed items so that a long album occupies one catalog slot.
create function public.artist_discography(artist_id uuid, start_at integer default 0)
returns table (id uuid, title text, classification text, song_count integer,
              art text, audio_path text, credits text, release_id uuid, release_name text)
language sql stable security invoker set search_path='' as $$
 with releases as materialized (
   select r.id,r.title,r.classification,r.song_count,r.cover,r.published_at
   from public.release_cards r where r.creator=artist_id
 ), items as (
   select r.id,r.title,r.classification,r.song_count,r.cover as art,null::text as audio_path,
          null::text as credits,r.id as release_id,r.title as release_name,0 as tier,r.published_at as added
   from releases r where r.song_count>=3
   union all
   select t.id,t.title,'Single',1,t.art_path,t.audio_path,t.credits,t.release_id,t.release_name,1,t.created_at
   from public.tracks t left join releases r on r.id=t.release_id
   where t.user_id=artist_id and (t.release_id is null or r.song_count<=2)
 )
 select id,title,classification,song_count,art,audio_path,credits,release_id,release_name
 from items order by tier,added desc,id limit 25 offset greatest(0,start_at)
$$;
revoke all on function public.artist_discography(uuid,integer) from public;
grant execute on function public.artist_discography(uuid,integer) to anon,authenticated;

-- Return authoritative totals and the listener's choice in the write request.
create function public.update_music_reaction(rec uuid, choice text)
returns table(likes bigint,my_vote integer,saved boolean)
language plpgsql volatile security invoker set search_path='' as $$
begin
 perform public.music_reaction(rec,choice);
 return query select m.likes,m.my_vote,m.saved from public.music_page(wanted=>rec) m;
end $$;
revoke all on function public.update_music_reaction(uuid,text) from public,anon;
grant execute on function public.update_music_reaction(uuid,text) to authenticated;

commit;
