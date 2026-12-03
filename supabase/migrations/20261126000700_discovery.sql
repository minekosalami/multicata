begin;

create policy block_post_reads on public.posts as restrictive for select using(public.mc_available(user_id));
alter table public.posts add column pinned boolean not null default false;
create unique index one_profile_pin on public.posts(user_id) where pinned;
create function public.pin_post(target uuid, pinned_state boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,42));
 if not exists(select from public.posts where id=target and user_id=auth.uid()) then raise exception 'Post unavailable';end if;
 update public.posts set pinned=false where user_id=auth.uid() and pinned;
 if pinned_state then update public.posts set pinned=true where id=target;end if;
end $$;
revoke all on function public.pin_post(uuid,boolean) from public,anon;
grant execute on function public.pin_post(uuid,boolean) to authenticated;

create function public.discover(query_text text default '', section text default 'All', category text default '', format text default '', start_at integer default 0, take integer default 16, ordering text default 'recent')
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
 and (ordering<>'following' or exists(select from public.follows f where f.owner=auth.uid() and f.peer=coalesce(t.user_id,k.archive_owner))) and (section<>'Recent' or t.release_id is null) and (category='' or t.genre::text=category) and (format='' or r.classification=format)
 and (strpos(lower(coalesce(t.title,'GrassCats Pop')),q)>0 or strpos(lower(coalesce(p.username,'LLiosette')),ltrim(q,'@'))>0 or strpos(lower(coalesce(t.release_name,'')),q)>0)
 union all select 'User',p.user_id,p.username,null,null,null,p.created_at,0 from public.profiles p where section in ('All','Users') and category='' and format='' and p.username is not null and public.mc_available(p.user_id) and strpos(lower(p.username),ltrim(q,'@'))>0
 union all select 'Article',a.id,a.title,null,null,null,a.published_at,0 from public.articles a where section in ('All','Articles') and category='' and format='' and a.published and public.mc_available(a.author) and strpos(lower(a.title),q)>0
 union all select 'Post',p.id,left(p.content,160),null,null,null,p.created_at,0 from public.searchable_posts(q,skip+n) p where section in ('All','Posts') and category='' and format=''
 ) select k,item,label,handle,art,typ,date from results order by case when ordering='liked' then score end desc,date desc nulls last,k,item limit n offset skip;
end $$;
create function public.searchable_posts(needle text,window_size integer) returns table(id uuid,content text,created_at timestamptz) language plpgsql stable security invoker set search_path='' as $$
begin if auth.uid() is not null then return query select p.id,p.content,p.created_at from public.posts p where public.mc_available(p.user_id) and strpos(lower(p.content),left(needle,160))>0
 order by p.created_at desc,p.id limit least(greatest(window_size,1),50050); end if;end $$;

create function public.browse_music_cards(section text,query_text text default '',category text default '',ordering text default 'recent',start_at integer default 0,take integer default 12)
returns setof jsonb language sql stable security invoker set search_path='' as $$
 select case when hit.kind='Song' then to_jsonb(m) else to_jsonb(hit) end
 from public.discover(query_text,section,category,'',start_at,take,ordering) with ordinality hit
 left join lateral public.music_page('recent',0,1,hit.id) m on hit.kind='Song' order by hit.ordinality
$$;

create index if not exists release_creator_recent on public.releases(creator,published_at desc,id);
create index if not exists posts_recent_search on public.posts(created_at desc,id);

commit;
