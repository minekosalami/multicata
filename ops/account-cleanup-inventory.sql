-- Pre-deletion inventory for a verified request, on a private operator connection.
-- Pass the stable UUID as psql -v member_id=... . Only counts are printed.
with subject as (select :'member_id'::uuid as id),
owned_articles as (select id from public.articles where author=(select id from subject))
select bucket_id,count(*) as objects,coalesce(sum((metadata->>'size')::bigint),0) as bytes
from storage.objects,subject where owner_id=subject.id::text or split_part(name,'/',1)=subject.id::text
 or (bucket_id='article-images' and split_part(name,'/',1) in(select id::text from owned_articles))
 or (bucket_id='creator-music' and name in (select stream_path from mc_radio.assets where profile=subject.id))
group by bucket_id;
