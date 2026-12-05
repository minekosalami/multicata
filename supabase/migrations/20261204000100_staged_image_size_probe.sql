begin;

create or replace function mc_internal.reserve_upload_key() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 -- Storage tries an insert for permission checks before it has the final object size.
 -- Enforce the image cap on measured bytes. The verifier also checks the stored object.
 if split_part(new.name,'/',2)<>'creator-music'
    and new.metadata->>'size' ~ '^[0-9]{1,18}$'
    and mc_internal.media_bytes('media-staging',new.metadata)>5242880 then
   raise exception 'Image exceeds 5 MiB';
 end if;
 insert into mc_internal.upload_keys values(new.name,split_part(new.name,'/',1)::uuid);
 return new;
end $$;

commit;
