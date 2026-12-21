create function public.post_comment_counts(posts uuid[])
returns table(post_id uuid, total bigint)
language sql stable security invoker set search_path='' as $$
    select p.id, count(c.id)
    from public.posts p
    left join public.community_comments c on c.post_id=p.id
    where cardinality(posts) between 1 and 100 and p.id=any(posts)
    group by p.id
$$;

revoke all on function public.post_comment_counts(uuid[]) from public, anon;
grant execute on function public.post_comment_counts(uuid[]) to authenticated;
