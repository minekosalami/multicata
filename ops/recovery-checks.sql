-- Data volume and permissions only. Do not export samples of member content.
select json_build_object(
 'users',(select count(*) from auth.users),'profiles',(select count(*) from public.profiles),
 'tracks',(select count(*) from public.tracks),'posts',(select count(*) from public.posts),
 'writing',(select count(*) from public.articles),'drafts',(select count(*) from public.articles where not published),
 'comments',(select count(*) from public.community_comments),'favorites',(select count(*) from public.music_favorites),
 'messages',(select count(*) from public.private_messages),'grants',(select count(*) from public.article_moderators),
 'owner_grant',(select count(*) from public.article_moderators where member='fd38626e-243b-43f2-aa00-365b23380bb0'),
 'assets',(select count(*) from mc_radio.assets),'approved',(select count(*) from mc_radio.assets where approved),'queue',(select count(*) from mc_radio.queue),
 'radio_admin_exposed',has_table_privilege('authenticated','mc_radio.assets','update'),
 'dm_rls',(select relrowsecurity from pg_class where oid='public.private_messages'::regclass),
 'reports_exposed',has_table_privilege('authenticated','public.message_reports','select'),
 'storage_policies',(select count(*) from pg_policies where schemaname='storage' and tablename='objects')
);
