-- Remember source attribution when administrator-uploaded recovery objects have
-- no Storage owner. Includes images whose article has subsequently been removed.
select format('insert into mc_internal.article_media_owners(name,member) values(%L,%L) on conflict(name) do update set member=excluded.member;',name,owner_id)
from storage.objects
where bucket_id='article-images' and owner_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
