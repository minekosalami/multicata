drop trigger if exists message_notice on public.private_messages;

create or replace function public.notice_feed()
returns table(id bigint,actor uuid,username text,kind text,seen boolean,topic text,target uuid,entry uuid)
language sql stable security invoker set search_path='' as $$
 select n.id,n.actor,p.username,n.kind,n.seen,
 case when c.article_id is not null then 'article' when c.record_id is not null then 'track'
      when coalesce(c.post_id,n.post_id) is not null then 'post' else 'guestbook' end,
 coalesce(c.article_id,c.record_id,c.post_id,n.post_id,c.profile_user,n.actor),c.id
 from public.community_notices n left join public.community_comments c on c.id=n.comment_id
 left join lateral(
   select pr.username from public.profiles pr where pr.user_id=n.actor order by pr.username nulls last,pr.id limit 1
 ) p on true
 where n.kind<>'message' and (n.comment_id is null or c.id is not null)
 order by n.created_at desc,n.id desc limit 100
$$;
