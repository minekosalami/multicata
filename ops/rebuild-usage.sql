-- Only invoked on an isolated restore. Older backups predate the quota table.
do $$
begin
 if to_regclass('mc_internal.media_usage') is null then return; end if;
 lock table storage.objects in share row exclusive mode;
 insert into mc_internal.article_media_owners(name,member)
 select o.name,a.author from storage.objects o join public.articles a on a.id::text=split_part(o.name,'/',1)
 where o.bucket_id='article-images' and o.owner_id is null on conflict(name) do nothing;
 delete from mc_internal.media_usage;
 insert into mc_internal.media_usage(member,bytes,objects)
 select member,sum(size),count(*) from (
   select mc_internal.media_member(bucket_id,name,owner_id) member,mc_internal.media_bytes(bucket_id,metadata) size
   from storage.objects
 ) restored where member is not null group by member;
end $$;
