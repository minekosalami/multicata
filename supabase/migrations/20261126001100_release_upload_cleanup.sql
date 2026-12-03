begin;

-- Only files explicitly reserved by the new editor qualify. Existing catalog and artwork never enter this ledger.
create table mc_internal.release_uploads(
 owner uuid references auth.users on delete cascade, draft uuid not null,bucket text not null,path text not null,
 retiring boolean not null default false,created_at timestamptz not null default now(),primary key(bucket,path)
);
create index release_uploads_owner on mc_internal.release_uploads(owner,draft);
create function public.reserve_release_file(target uuid,bucket_name text,object_path text) returns void language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid();begin
 if who is null or target is null or bucket_name not in ('community-images','creator-music') or split_part(object_path,'/',1) is distinct from who::text or
 object_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|mp3|wav|m4a|flac|opus|ogg|oga)$' then raise exception 'Invalid release upload';end if;
 perform pg_advisory_xact_lock(hashtextextended(who::text,41));
 if not exists(select from public.creator_drafts d where d.owner=who and d.id=target and d.kind='release') then raise exception 'Save a draft first';end if;
 if exists(select from mc_internal.release_uploads where owner=who and draft=target and bucket=bucket_name and path=object_path and not retiring) then return;end if;
 if exists(select from storage.objects where bucket_id=bucket_name and name=object_path) or
 (select count(*) from mc_internal.release_uploads where owner=who)>=1200 then raise exception 'File reservation unavailable';end if;
 insert into mc_internal.release_uploads(owner,draft,bucket,path) values(who,target,bucket_name,object_path);
end $$;
create function mc_internal.release_file_used(bucket_name text,object_path text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.tracks t where (bucket_name='creator-music' and t.audio_path=object_path) or (bucket_name='community-images' and t.art_path=object_path))
 or (bucket_name='community-images' and (exists(select from public.releases where cover=object_path) or exists(select from mc_internal.prior_track_details where art=object_path)
 or exists(select from public.profiles where banner_path=object_path or background_path=object_path)))
$$;
create function public.abandoned_release_files() returns table(bucket text,path text) language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid();begin
 perform pg_advisory_xact_lock(hashtextextended(who::text,41));
 delete from mc_internal.release_uploads u where u.owner=who and mc_internal.release_file_used(u.bucket,u.path);
 return query with candidates as(select u.path,u.bucket from mc_internal.release_uploads u where u.owner=who
 and not exists(select from public.creator_drafts d where d.id=u.draft and d.owner=who)
 and (u.retiring or u.created_at<now()-interval '1 day') order by u.created_at limit 50)
 update mc_internal.release_uploads u set retiring=true from candidates c where u.path=c.path and u.bucket=c.bucket returning u.bucket,u.path;
end $$;
create function public.finish_release_cleanup(bucket_name text,object_path text) returns void language sql security definer set search_path='' as $$
 delete from mc_internal.release_uploads u where u.owner=auth.uid() and u.bucket=bucket_name and u.path=object_path and u.retiring
 and not exists(select from storage.objects where bucket_id=u.bucket and name=u.path)
$$;
create function mc_internal.claim_release_media() returns trigger language plpgsql security definer set search_path='' as $$
declare who uuid; keys text[];begin
 if tg_table_name='releases' then who:=new.creator;keys:=array[new.cover];
 elsif tg_table_name='profiles' then who:=new.user_id;keys:=array[new.banner_path,new.background_path];
 else who:=new.user_id;keys:=array[new.audio_path,new.art_path];end if;
 if exists(select from mc_internal.release_uploads where owner=who and path=any(keys)) then
 perform pg_advisory_xact_lock(hashtextextended(who::text,41));
 if exists(select from mc_internal.release_uploads where owner=who and path=any(keys) and retiring) then raise exception 'Upload expired. Select the file again.';end if;
 delete from mc_internal.release_uploads where owner=who and path=any(keys);
 end if;return new;
end $$;
create trigger release_media_used before insert or update on public.releases for each row execute function mc_internal.claim_release_media();
create trigger song_media_used before insert or update on public.tracks for each row execute function mc_internal.claim_release_media();
create trigger profile_release_media_used before insert or update on public.profiles for each row execute function mc_internal.claim_release_media();
create function public.protected_cover(object_path text) returns boolean language sql stable security definer set search_path='' as $$
 select mc_internal.release_file_used('community-images',object_path)
$$;
create policy preserve_prior_cover on storage.objects as restrictive for delete to authenticated using
 (bucket_id<>'community-images' or not public.protected_cover(name));
revoke all on function public.reserve_release_file(uuid,text,text),public.abandoned_release_files(),public.finish_release_cleanup(text,text) from public,anon;
grant execute on function public.reserve_release_file(uuid,text,text),public.abandoned_release_files(),public.finish_release_cleanup(text,text) to authenticated;

-- Release procedure: rehearse 00600 through 01100 in timestamp order on the restored
-- 0.7 staging schema. Deploy matching delete-account, announcement-mail, media-verify
-- and static files together after authorization. Configure the verified sender and
-- worker secrets before mc_internal.set_mail_dispatch(true). The dispatcher is opt-in.
-- After legal review activate the approved revision with:
-- update mc_internal.policy_versions set active=true where version='0.7';
-- Rollback: suspend publishing and email dispatch first. Preserve release membership,
-- draft rows, case history, consent receipts, catalog and media. Roll forward with
-- compatible UI/Edge versions. The pre-release uploader cannot insert tracks directly.
-- Do not drop these tables or restore over newer member writes to roll back a UI change.

commit;
