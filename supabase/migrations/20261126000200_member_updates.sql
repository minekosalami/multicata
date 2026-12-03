begin;

-- Counts committed changes only. A member may still rename over their lifetime.
create trigger profile_update_budget after update on public.profiles
for each row when (auth.uid() is not null and old is distinct from new) execute function public.mc_limit('30');
create trigger favorite_budget after insert on public.music_favorites
for each row when (auth.uid() is not null) execute function public.mc_limit('90');

-- Trigger execution does not require a callable Data API function.
revoke execute on function public.article_revision(),public.log_feature(),
 public.reset_article_feature(),public.stamp_comment_edit() from public,anon,authenticated;
revoke execute on function public.set_article_feature(uuid,integer,boolean,text),
 public.my_writing_votes(text,uuid[]) from public,anon;
grant execute on function public.set_article_feature(uuid,integer,boolean,text),
 public.my_writing_votes(text,uuid[]) to authenticated;

commit;
