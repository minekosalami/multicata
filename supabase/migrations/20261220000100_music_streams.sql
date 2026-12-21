begin;

create table mc_internal.track_stream_totals (
    track uuid primary key references public.tracks on delete cascade,
    total bigint not null default 0
);
create table mc_internal.track_stream_cooldowns (
    member uuid references auth.users on delete cascade,
    track uuid references public.tracks on delete cascade,
    counted_at timestamptz not null,
    primary key (member, track)
);
create index track_stream_cooldowns_track on mc_internal.track_stream_cooldowns(track);
revoke all on mc_internal.track_stream_totals, mc_internal.track_stream_cooldowns from public, anon, authenticated;

create function public.playback_details(recordings uuid[])
returns table(id uuid, release_id uuid, cover text, seconds double precision, streams bigint)
language sql stable security definer set search_path='' as $$
    select t.id, case when r.classification in ('Album', 'EP') then r.id end,
           coalesce(r.cover, t.art_path), t.duration_seconds::double precision, coalesce(s.total, 0)
    from public.tracks t
    left join public.release_cards r on r.id=t.release_id
    left join mc_internal.track_stream_totals s on s.track=t.id
    where cardinality(recordings) between 1 and 100 and t.id=any(recordings);
$$;

create function public.count_music_stream(recording uuid)
returns table(streams bigint)
language plpgsql security definer set search_path='' as $$
declare
    listener uuid := auth.uid();
    listen_time timestamptz := now();
begin
    if listener is null or not exists(select 1 from public.tracks where id=recording) then
        return;
    end if;
    insert into mc_internal.track_stream_cooldowns as cooldown(member, track, counted_at)
    values (listener, recording, listen_time)
    on conflict (member, track) do update set counted_at=excluded.counted_at
    where cooldown.counted_at <= excluded.counted_at - interval '10 minutes';
    if found then
        insert into mc_internal.track_stream_totals as totals(track,total)
        values (recording,1)
        on conflict (track) do update set total=totals.total+1;
    end if;
    return query select s.total from mc_internal.track_stream_totals s where s.track=recording;
end;
$$;

revoke all on function public.playback_details(uuid[]), public.count_music_stream(uuid) from public, anon, authenticated;
grant execute on function public.playback_details(uuid[]) to anon, authenticated;
grant execute on function public.count_music_stream(uuid) to authenticated;
commit;
