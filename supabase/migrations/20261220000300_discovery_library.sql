begin;

create function public.saved_albums(start_at integer default 0)
returns setof public.release_cards
language sql stable security invoker set search_path='' as $$
    select release.*
    from public.release_cards release
    where auth.uid() is not null
      and release.classification in ('Album','EP')
      and release.song_count > 0
      and not exists (
          select 1 from public.tracks track
          where track.release_id=release.id and not exists (
              select 1 from public.music_favorites favorite
              where favorite.record_id=track.id and favorite.owner=auth.uid()
          )
      )
    order by release.published_at desc, release.id
    limit 17 offset greatest(start_at,0);
$$;

-- The cooldown table already records each member's latest qualified listen.
-- Count distinct recent listeners without publishing individual listening data.
create function public.popular_music_this_week()
returns table(id uuid)
language sql stable security definer set search_path='' as $$
    select track.id
    from mc_internal.track_stream_cooldowns listen
    join public.tracks track on track.id=listen.track
    where listen.counted_at >= now()-interval '7 days' and public.mc_available(track.user_id)
    group by track.id
    order by count(*) desc, track.id
    limit 10;
$$;
create index track_stream_cooldowns_recent on mc_internal.track_stream_cooldowns(counted_at desc);

create function public.inbox_previews()
returns table(peer uuid, body text)
language sql stable security invoker set search_path='' as $$
    with messages as (
        select case when sender=auth.uid() then recipient else sender end as partner,
               private_messages.body, created_at, id
        from public.private_messages
        where auth.uid() in (sender,recipient)
    )
    select distinct on (partner) partner, left(body,120)
    from messages
    order by partner, created_at desc, id desc;
$$;

create table public.profile_showcase (
    creator uuid primary key references auth.users on delete cascade default auth.uid(),
    kind text not null check (kind in ('Release','Article','Post')),
    target uuid not null
);
alter table public.profile_showcase enable row level security;
create policy showcase_read on public.profile_showcase for select
    using (public.mc_available(creator) and (kind <> 'Post' or auth.uid() is not null));
create policy showcase_manage on public.profile_showcase for all to authenticated
    using (creator=auth.uid())
    with check (
        creator=auth.uid() and (
            (kind='Release' and exists(select 1 from public.release_cards r where r.id=target and r.creator=auth.uid()))
            or (kind='Article' and exists(select 1 from public.articles a where a.id=target and a.author=auth.uid() and a.published))
            or (kind='Post' and exists(select 1 from public.posts p where p.id=target and p.user_id=auth.uid() and p.image_path is not null))
        )
    );

create function public.random_creator()
returns table(user_id uuid,username text)
language sql volatile security invoker set search_path='' as $$
    select p.user_id,p.username
    from (
        select distinct on (profile.user_id) profile.user_id,profile.username
        from public.profiles profile
        where profile.username is not null and public.mc_available(profile.user_id)
          and (exists(select from public.tracks t where t.user_id=profile.user_id)
            or exists(select from public.articles a where a.author=profile.user_id and a.published))
        order by profile.user_id,profile.username,profile.id
    ) p
    order by random()
    limit 1;
$$;
revoke all on function public.random_creator() from public;
grant execute on function public.random_creator() to anon, authenticated;

create function public.album_catalog(query_text text default '', category text default '', start_at integer default 0, take integer default 9)
returns table(kind text,id uuid,title text,artist text,cover text,classification text,song_count integer)
language sql stable security invoker set search_path='' as $$
    select 'Release', r.id, r.title, r.username, r.cover, r.classification, r.song_count
    from public.release_cards r
    where r.classification in ('Album','EP') and (category='' or r.genre::text=category)
      and (query_text='' or position(lower(left(query_text,160)) in lower(concat_ws(' ',r.title,r.username)))>0)
    order by r.published_at desc,r.id
    limit least(greatest(take,1),50) offset greatest(start_at,0);
$$;

create function public.art_gallery(artist uuid default null, start_at integer default 0)
returns table(id uuid,user_id uuid,content text,image_path text,username text)
language sql stable security invoker set search_path='' as $$
    select p.id, p.user_id, p.content, p.image_path, author.username
    from public.posts p
    left join public.profiles author on author.user_id=p.user_id
    where auth.uid() is not null and p.image_path is not null and (artist is null or artist=p.user_id)
    order by p.created_at desc,p.id desc
    limit 13 offset greatest(start_at,0);
$$;

revoke all on function public.album_catalog(text,text,integer,integer), public.art_gallery(uuid,integer) from public;
grant execute on function public.album_catalog(text,text,integer,integer) to anon, authenticated;
grant execute on function public.art_gallery(uuid,integer) to authenticated;

revoke all on public.profile_showcase from public, anon, authenticated;
grant select on public.profile_showcase to anon, authenticated;
grant insert(kind,target), update(kind,target), delete on public.profile_showcase to authenticated;
revoke all on function public.saved_albums(integer), public.popular_music_this_week(), public.inbox_previews() from public;
grant execute on function public.saved_albums(integer), public.inbox_previews() to authenticated;
grant execute on function public.popular_music_this_week() to anon, authenticated;
commit;
