create function public.public_post_page(before_time timestamptz default null,before_id uuid default null)
returns table(id uuid,user_id uuid,content text,created_at timestamptz,track text,track_id uuid,publicly_visible boolean)
language sql stable security invoker set search_path='' as $$
 select p.id,p.user_id,p.content,p.created_at,p.track,p.track_id,p.publicly_visible
 from public.posts p
 where p.publicly_visible
 and (before_time is null or (p.created_at,p.id)<(before_time,before_id))
 order by p.created_at desc,p.id desc
 limit 31
$$;

revoke all on function public.public_post_page(timestamptz,uuid) from public;
grant execute on function public.public_post_page(timestamptz,uuid) to anon,authenticated;
