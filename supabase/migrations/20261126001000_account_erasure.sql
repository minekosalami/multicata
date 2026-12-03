begin;

-- Service-only. Caller derives member from verified Auth credentials.
create function public.erasure_files(subject uuid) returns table(bucket text,path text) language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(subject::text,44));
 insert into mc_internal.deletion_requests(member) values(subject) on conflict do nothing;
 return query select o.bucket_id,o.name from storage.objects o where o.owner_id=subject::text
 or (o.bucket_id in('media-staging','creator-music','avatars','community-images','post-images','radio-announcements') and split_part(o.name,'/',1)=subject::text)
 or (o.bucket_id='article-images' and exists(select from public.articles a where a.author=subject and a.id::text=split_part(o.name,'/',1)))
 or (o.bucket_id='creator-music' and exists(select from mc_radio.assets a where a.profile=subject and a.stream_path=o.name)
 and not exists(select from mc_radio.assets a where a.profile is distinct from subject and a.stream_path=o.name))
 order by o.bucket_id,o.name limit 100;
end $$;
create function public.erasure_finish(subject uuid) returns void language plpgsql security definer set search_path='' as $$begin
 if not exists(select from mc_internal.deletion_requests where member=subject) or exists(select from public.erasure_files(subject)) then raise exception 'Storage cleanup pending';end if;
 delete from mc_internal.media_usage where member=subject;
 delete from mc_internal.article_media_owners where member=subject;
 delete from mc_radio.assets where provider='announcement' and split_part(path,'/',1)=subject::text;
 delete from public.messages where user_id=subject;
 delete from mc_internal.support_cases where member=subject;
 delete from mc_internal.reports where reporter=subject;
 delete from public.posts where user_id=subject;
 delete from public.profiles where user_id=subject;
end $$;
create function mc_internal.protect_erasure() returns trigger language plpgsql security definer set search_path='' as $$
declare who uuid;begin
 who:=mc_internal.media_member(new.bucket_id,new.name,new.owner_id);
 if who is not null then perform pg_advisory_xact_lock(hashtextextended(who::text,44));
 if exists(select from mc_internal.deletion_requests where member=who) then raise exception 'Account deletion in progress';end if;end if;return new;
end $$;
create trigger protect_erasure before insert or update on storage.objects for each row execute function mc_internal.protect_erasure();
revoke all on function public.erasure_files(uuid),public.erasure_finish(uuid) from public,anon,authenticated;
grant execute on function public.erasure_files(uuid),public.erasure_finish(uuid) to service_role;

commit;
