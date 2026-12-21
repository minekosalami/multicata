create function public.playback_suggestions(recording uuid, continue_release boolean default false)
returns table(kind text,id uuid,title text,artist text,audio_path text,art text)
language sql stable security invoker set search_path='' as $$
 with current_track as (
   select genre,release_id,position from public.tracks where id=recording
 ), following_tracks as (
   select 'release'::text kind,m.id,m.title,m.artist,m.audio_path,m.art,0 priority,t.position::bigint sequence
   from current_track c join public.tracks t on t.release_id=c.release_id and t.position>c.position
   cross join lateral public.music_page('recent',0,1,t.id) m
   where continue_release
 ), matching as (
   select 'genre'::text kind,m.id,m.title,m.artist,m.audio_path,m.art,1 priority,hit.ordinality sequence
   from current_track c
   cross join lateral public.browse_music_cards('Tracks','',c.genre::text,'liked',0,10) with ordinality hit(card,ordinality)
   cross join lateral jsonb_to_record(hit.card) as m(id uuid,title text,artist text,audio_path text,art text)
   where c.genre is not null
 ), popular as (
   select 'popular'::text kind,m.id,m.title,m.artist,m.audio_path,m.art,2 priority,m.ordinality sequence
   from public.music_page('liked',0,10) with ordinality m
 )
 select suggestion.kind,suggestion.id,suggestion.title,suggestion.artist,suggestion.audio_path,suggestion.art
 from (
   select * from following_tracks
   union all select * from matching
   union all select * from popular
 ) suggestion
 order by suggestion.priority,suggestion.sequence,suggestion.id
$$;

revoke all on function public.playback_suggestions(uuid,boolean) from public;
grant execute on function public.playback_suggestions(uuid,boolean) to anon,authenticated;
