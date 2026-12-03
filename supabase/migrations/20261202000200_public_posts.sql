begin;

alter table public.posts add column publicly_visible boolean not null default false;
grant update (publicly_visible) on public.posts to authenticated;
revoke select on public.posts from public,anon;
grant select (id,user_id,content,created_at,track,track_id,publicly_visible) on public.posts to anon;
create policy guest_shared_posts on public.posts for select to anon using(publicly_visible);
create policy guest_shared_posts_only on public.posts as restrictive for select to anon using(publicly_visible);

create or replace function public.publish_post_draft(target uuid,body text,extras jsonb)
returns void language plpgsql security invoker set search_path='' as $$
begin
 delete from public.creator_drafts where id=target and kind='post' and owner=auth.uid();
 if not found then raise exception 'Draft unavailable';end if;
 insert into public.posts(user_id,content,track,track_id,image_path,publicly_visible)
 values(auth.uid(),body,extras->>'track',(extras->>'track_id')::uuid,extras->>'image_path',
        coalesce(extras->'publicly_visible'='true'::jsonb,false));
end $$;

create or replace function public.searchable_posts(needle text,window_size integer)
returns table(id uuid,content text,created_at timestamptz) language sql stable security invoker set search_path='' as $$
 select p.id,p.content,p.created_at from public.posts p
 where (auth.uid() is not null or p.publicly_visible)
 and public.mc_available(p.user_id) and strpos(lower(p.content),left(needle,160))>0
 order by p.created_at desc,p.id limit least(greatest(window_size,1),50050)
$$;

commit;
