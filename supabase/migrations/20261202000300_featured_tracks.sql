begin;

create table public.featured_tracks (
    creator uuid primary key references auth.users(id) on delete cascade,
    track uuid not null references public.tracks(id) on delete cascade
);
alter table public.featured_tracks enable row level security;
revoke all on public.featured_tracks from public,anon,authenticated;
grant select on public.featured_tracks to anon,authenticated;
create policy visible_featured_tracks on public.featured_tracks for select using (public.mc_available(creator));

create function public.feature_profile_track(target uuid) returns void
language plpgsql security definer set search_path='' as $$
declare member uuid:=auth.uid();
begin
    if member is null then raise exception 'Sign in to choose a featured track.';end if;
    if target is null then
        delete from public.featured_tracks where creator=member;
    else
        if not exists(select 1 from public.tracks where id=target and user_id=member) then
            raise exception 'Choose one of your published tracks.';
        end if;
        insert into public.featured_tracks(creator,track) values(member,target)
        on conflict(creator) do update set track=excluded.track;
    end if;
end $$;
revoke all on function public.feature_profile_track(uuid) from public,anon;
grant execute on function public.feature_profile_track(uuid) to authenticated;

commit;
