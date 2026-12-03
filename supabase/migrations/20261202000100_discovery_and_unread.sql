begin;

create or replace function public.discover(query_text text default '', section text default 'All', category text default '', format text default '', start_at integer default 0, take integer default 16, ordering text default 'recent')
returns table(kind text,id uuid,title text,artist text,cover text,classification text,published timestamptz) language plpgsql stable security invoker set search_path='' as $$
declare q text:=left(lower(trim(query_text)),160); skip int:=least(greatest(start_at,0),50000); n int:=least(greatest(take,1),50);
begin
 return query with results as (
 select 'Release' k,r.id item,r.title label,r.username handle,r.cover art,r.classification typ,r.published_at date,0::bigint score
 from public.release_cards r where section in ('All','Music','Recent','Releases') and (category='' or r.genre::text=category) and (format='' or r.classification=format)
 and (strpos(lower(r.title),q)>0 or strpos(lower(r.username),ltrim(q,'@'))>0)
 union all select 'Song',k.id,coalesce(t.title,'GrassCats Pop'),coalesce(p.username,'LLiosette'),t.art_path,r.classification,t.created_at,
 case when ordering='liked' then (select m.likes from public.music_page('recent',0,1,k.id) m) else 0 end
 from public.music_keys k left join public.tracks t on t.id=k.track_id left join public.release_cards r on r.id=t.release_id
 left join lateral(select pr.username from public.profiles pr where pr.user_id=coalesce(t.user_id,k.archive_owner) order by pr.username nulls last,pr.id limit 1)p on true
 where section in ('Music','All','Recent','Tracks') and (k.track_id is null or t.id is not null) and public.mc_available(coalesce(t.user_id,k.archive_owner))
 and (ordering<>'following' or exists(select from public.follows f where f.owner=auth.uid() and f.peer=coalesce(t.user_id,k.archive_owner))) and (section<>'Recent' or t.release_id is null) and (category='' or t.genre::text=category) and (format='' or coalesce(r.classification,'Single')=format)
 and (strpos(lower(coalesce(t.title,'GrassCats Pop')),q)>0 or strpos(lower(coalesce(p.username,'LLiosette')),ltrim(q,'@'))>0 or strpos(lower(coalesce(t.release_name,'')),q)>0)
 union all select 'User',p.user_id,p.username,null,null,null,p.created_at,0 from public.profiles p where section in ('All','Users') and category='' and format='' and p.username is not null and public.mc_available(p.user_id) and strpos(lower(p.username),ltrim(q,'@'))>0
 union all select 'Article',a.id,a.title,null,null,null,a.published_at,0 from public.articles a where section in ('All','Articles') and category='' and format='' and a.published and public.mc_available(a.author) and strpos(lower(a.title),q)>0
 union all select 'Post',p.id,left(p.content,160),null,null,null,p.created_at,0 from public.searchable_posts(q,skip+n) p where section in ('All','Posts') and category='' and format=''
 ) select k,item,label,handle,art,typ,date from results order by case when ordering='liked' then score end desc,date desc nulls last,k,item limit n offset skip;
end $$;
create function public.following_activity(start_at integer default 0,take integer default 16)
returns table(kind text,id uuid,title text,artist text,cover text,classification text,published timestamptz)
language sql stable security invoker set search_path='' as $$
 with followed as (
    select f.peer,p.username from public.follows f
    left join lateral (
        select pr.username from public.profiles pr where pr.user_id=f.peer
        order by pr.username nulls last,pr.id limit 1
    ) p on true
    where f.owner=auth.uid() and public.mc_available(f.peer)
 ), entries as (
    select 'Release'::text k,r.id item,r.title label,f.username handle,r.cover art,r.classification typ,r.published_at moment
    from followed f join public.release_cards r on r.creator=f.peer
    union all select 'Song',t.id,t.title,f.username,t.art_path,'Single',t.created_at
    from followed f join public.tracks t on t.user_id=f.peer where t.release_id is null
    union all select 'Article',a.id,a.title,f.username,null,null,a.published_at
    from followed f join public.articles a on a.author=f.peer where a.published
    union all select 'Post',p.id,left(p.content,120),f.username,null,null,p.created_at
    from followed f join public.posts p on p.user_id=f.peer
 )
 select k,item,label,handle,art,typ,moment from entries
 order by moment desc nulls last,k,item
 limit least(greatest(coalesce(take,16),1),50) offset least(greatest(coalesce(start_at,0),0),50000)
$$;
revoke all on function public.following_activity(integer,integer) from public,anon;
grant execute on function public.following_activity(integer,integer) to authenticated;

create function public.creator_directory(start_at integer default 0,take integer default 16)
returns table(user_id uuid,username text)
language sql stable security invoker set search_path='' as $$
 select p.user_id,p.username from (
   select distinct on (pr.user_id) pr.user_id,pr.username from public.profiles pr
   where pr.username is not null and public.mc_available(pr.user_id)
   and (exists(select from public.tracks t where t.user_id=pr.user_id)
     or exists(select from public.articles a where a.author=pr.user_id and a.published))
   order by pr.user_id,pr.username,pr.id
 ) p
 order by lower(p.username),p.user_id
 limit least(greatest(coalesce(take,16),1),50) offset least(greatest(coalesce(start_at,0),0),50000)
$$;
revoke all on function public.creator_directory(integer,integer) from public;
grant execute on function public.creator_directory(integer,integer) to anon,authenticated;

create function public.unread_message_count() returns bigint
language sql stable security invoker set search_path='' as $$
 select coalesce(sum(t.unread),0)::bigint from public.inbox_threads() t
 where public.mc_available(t.peer)
$$;
revoke all on function public.unread_message_count() from public,anon;
grant execute on function public.unread_message_count() to authenticated;

commit;
