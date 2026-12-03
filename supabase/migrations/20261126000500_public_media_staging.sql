begin;

-- Public artifacts keep their original identifiers; only new writes enter staging.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('media-staging','media-staging',false,52428800,array['audio/mpeg','audio/wav','audio/flac','audio/mp4','audio/ogg','image/png','image/jpeg']);
create policy stage_owned_media on storage.objects for insert to authenticated with check (
 bucket_id='media-staging' and split_part(name,'/',1)=auth.uid()::text and
 (name ~ '^[0-9a-f-]{36}/creator-music/[0-9a-f-]{36}\.(mp3|wav|flac|m4a|ogg|oga|opus)$'
 or name ~ '^[0-9a-f-]{36}/community-images/[0-9a-f-]{36}\.(png|jpg)$'
 or name ~ '^[0-9a-f-]{36}/avatars/avatar-[0-9a-f-]{36}\.(png|jpg)$'));
create policy verify_before_public_insert on storage.objects as restrictive for insert to anon,authenticated
 with check(bucket_id not in ('creator-music','avatars','community-images'));
create policy immutable_pending_and_public on storage.objects as restrictive for update to anon,authenticated
 using(bucket_id not in ('creator-music','avatars','community-images','media-staging'))
 with check(bucket_id not in ('creator-music','avatars','community-images','media-staging'));
create policy verifier_removes_pending on storage.objects as restrictive for delete to anon,authenticated using(bucket_id<>'media-staging');
-- Isolate unpublished source bytes even if an older instance has a broad read policy.
create policy private_pending on storage.objects as restrictive for select to anon,authenticated using(bucket_id<>'media-staging');

alter function mc_internal.media_member(text,text,text) rename to media_member_existing;
create function mc_internal.media_member(bucket text,object_name text,object_owner text) returns uuid
language sql stable security definer set search_path='' as $$
 select mc_internal.media_member_existing(case when bucket='media-staging' then 'creator-music' else bucket end,object_name,object_owner)
$$;
alter function mc_internal.media_bytes(text,jsonb) rename to media_bytes_existing;
create function mc_internal.media_bytes(bucket text, meta jsonb) returns bigint language sql immutable set search_path='' as $$
 select mc_internal.media_bytes_existing(case when bucket='media-staging' then 'creator-music' else bucket end,meta)
$$;
revoke all on function mc_internal.media_member(text,text,text),mc_internal.media_bytes(text,jsonb) from public,anon,authenticated;

-- A signing key/path can represent only one generation of bytes even after a failed verification.
create table mc_internal.upload_keys(path text primary key,member uuid not null references auth.users on delete cascade);
revoke all on mc_internal.upload_keys from public,anon,authenticated;
create function mc_internal.reserve_upload_key() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if split_part(new.name,'/',2)<>'creator-music' and mc_internal.media_bytes('media-staging',new.metadata)>5242880 then
 raise exception 'Image exceeds 5 MiB';end if;
 insert into mc_internal.upload_keys values(new.name,split_part(new.name,'/',1)::uuid);
 return new;
end $$;
revoke all on function mc_internal.reserve_upload_key() from public,anon,authenticated;
create trigger reserve_upload_key after insert on storage.objects for each row when(new.bucket_id='media-staging') execute function mc_internal.reserve_upload_key();

commit;
