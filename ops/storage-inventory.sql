-- Used in a private backup directory only. Never print member object names to logs.
select json_build_object(
 'buckets',(select json_agg(json_build_array(id,public,file_size_limit,allowed_mime_types) order by id) from storage.buckets),
 'objects',coalesce((select json_object_agg(bucket_id||'/'||name,(metadata->>'size')::bigint)
                     from storage.objects),'{}'::json),
 'versions',coalesce((select json_object_agg(bucket_id||'/'||name,json_build_object(
     'version',to_jsonb(o)->>'version','etag',metadata->>'eTag',
     'type',metadata->>'mimetype','cache',metadata->>'cacheControl',
     'owner_id',to_jsonb(o)->>'owner_id','owner',to_jsonb(o)->>'owner'))
     from storage.objects o),'{}'::json)
);
