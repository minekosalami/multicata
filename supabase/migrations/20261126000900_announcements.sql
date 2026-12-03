begin;

create table mc_internal.featured_creators(member uuid primary key references auth.users on delete cascade);
insert into mc_internal.featured_creators select id from auth.users where id='1ff75672-167f-4cb9-a7cd-9ed41b8c366e';
create table mc_internal.announcements(id uuid primary key,title text not null,body text not null,audience text not null,send_email boolean not null,actor uuid,created_at timestamptz default now());
create table mc_internal.mail_queue(announcement uuid references mc_internal.announcements on delete cascade,member uuid references auth.users on delete cascade,
 started_at timestamptz,claimed_at timestamptz,delivered_at timestamptz, primary key(announcement,member));
create table mc_internal.mail_tokens(member uuid primary key references auth.users on delete cascade, token uuid unique not null default gen_random_uuid());
create function public.send_announcement(request_id uuid,title text,body text,audience text,email_delivery boolean default false) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.support_moderator() then raise exception 'Moderator required';end if;
 if length(trim(title)) not between 1 and 150 or length(trim(body)) not between 1 and 3000 or audience not in ('All members','Featured creators','Staff only') then raise exception 'Check announcement details';end if;
 insert into mc_internal.announcements values(request_id,trim(title),trim(body),audience,email_delivery,auth.uid(),now()) on conflict do nothing;if not found then return;end if;
 with recipients as (select u.id from auth.users u where audience='All members' or (audience='Staff only' and u.id=auth.uid()) or (audience='Featured creators' and exists(select from mc_internal.featured_creators f where f.member=u.id))),
 notices as (insert into public.community_notices(recipient,actor,kind,headline,detail) select id,id,'announcement',trim(title),trim(body) from recipients returning recipient)
 insert into mc_internal.mail_queue(announcement,member) select request_id,n.recipient from notices n join public.member_preferences p on p.member=n.recipient where email_delivery and p.announcement_email;
end $$;
create table mc_internal.mail_backoff(singleton boolean primary key check(singleton),resume_at timestamptz not null);
create function public.defer_announcement_mail(wait_seconds integer) returns void language sql security definer set search_path='' as $$
 insert into mc_internal.mail_backoff values(true,now()+make_interval(secs=>greatest(1,wait_seconds))) on conflict(singleton) do update set resume_at=greatest(excluded.resume_at,mc_internal.mail_backoff.resume_at)
$$;
revoke all on function public.defer_announcement_mail(integer) from public,anon,authenticated;
grant execute on function public.defer_announcement_mail(integer) to service_role;
create function public.claim_announcement_mail() returns table(announcement uuid,member uuid,title text,body text,token uuid) language sql security definer set search_path='' as $$
 with next as (select q.announcement,q.member from mc_internal.mail_queue q join public.member_preferences p on p.member=q.member and p.announcement_email
 where not exists(select from mc_internal.mail_backoff where resume_at>now()) and delivered_at is null and (claimed_at is null or claimed_at<now()-interval '2 minutes') and (started_at is null or started_at>now()-interval '23 hours')
 order by q.announcement,q.member limit 1 for update of q skip locked),
 claimed as (update mc_internal.mail_queue q set started_at=coalesce(started_at,now()),claimed_at=now() from next n where (q.announcement,q.member)=(n.announcement,n.member) returning q.*),
 tokens as (insert into mc_internal.mail_tokens(member) select c.member from claimed c on conflict(member) do update set member=excluded.member returning *)
 select c.announcement,c.member,a.title,a.body,t.token from claimed c join mc_internal.announcements a on a.id=c.announcement join tokens t on t.member=c.member
$$;
create function public.complete_announcement_mail(item uuid,recipient uuid) returns void language sql security definer set search_path='' as $$
 update mc_internal.mail_queue set delivered_at=now() where announcement=item and member=recipient
$$;
create function public.unsubscribe_announcements(code uuid) returns void language sql security definer set search_path='' as $$
 update public.member_preferences set announcement_email=false where member=(select member from mc_internal.mail_tokens where token=code)
$$;
create function mc_internal.cancel_mail() returns trigger language plpgsql security definer set search_path='' as $$begin
 if not new.announcement_email then delete from mc_internal.mail_queue where member=new.member and delivered_at is null;delete from mc_internal.mail_tokens where member=new.member;end if;return new;
end $$;
create trigger cancel_mail after update of announcement_email on public.member_preferences for each row execute function mc_internal.cancel_mail();
create function mc_internal.preference_notice() returns trigger language plpgsql security definer set search_path='' as $$
declare prefs public.member_preferences;begin select * into prefs from public.member_preferences where member=new.recipient;
 if (new.kind='follow' and prefs.followers=false) or (new.kind in ('comment','reply','mention') and prefs.replies=false)
 or (new.kind='like' and prefs.likes=false) or (new.kind='message' and prefs.messages=false) then return null;end if;return new;
end $$;
create trigger honor_notification_settings before insert on public.community_notices for each row execute function mc_internal.preference_notice();
create unique index notice_like_once on public.community_notices(recipient,actor,headline) where kind='like';
create function mc_internal.social_notice() returns trigger language plpgsql security definer set search_path='' as $$
declare receiver uuid;begin
 if tg_table_name='private_messages' then insert into public.community_notices(recipient,actor,kind,headline) values(new.recipient,new.sender,'message','New private message');
 elsif new.value=1 then
  if tg_table_name='music_votes' then select user_id into receiver from public.tracks where id=new.record_id;
   if receiver<>new.owner then insert into public.community_notices(recipient,actor,kind,headline) values(receiver,new.owner,'like','Liked a song: '||new.record_id) on conflict do nothing;end if;
  elsif tg_table_name='writing_votes' then
   if new.article is not null then select author into receiver from public.articles where id=new.article;
   else select author into receiver from public.community_comments where id=new.entry;end if;
   if receiver<>new.voter then insert into public.community_notices(recipient,actor,kind,headline) values(receiver,new.voter,'like','Liked writing: '||coalesce(new.article,new.entry)) on conflict do nothing;end if;
  end if;
 end if;return new;end $$;
create trigger writing_like_notice after insert or update on public.writing_votes for each row execute function mc_internal.social_notice();
create trigger message_notice after insert on public.private_messages for each row execute function mc_internal.social_notice();
create trigger like_notice after insert or update on public.music_votes for each row execute function mc_internal.social_notice();
create function public.account_sessions() returns table(id uuid,created_at timestamptz,user_agent text) language plpgsql stable security definer set search_path='' as $$
begin if to_regclass('auth.sessions') is not null then return query execute 'select id,created_at,user_agent from auth.sessions where user_id=$1 and (not_after is null or not_after>now()) order by created_at desc limit 50' using auth.uid();end if;end $$;
revoke all on function public.claim_announcement_mail(),public.complete_announcement_mail(uuid,uuid),public.account_sessions(),public.send_announcement(uuid,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.claim_announcement_mail(),public.complete_announcement_mail(uuid,uuid) to service_role;
grant execute on function public.account_sessions(),public.send_announcement(uuid,text,text,text,boolean) to authenticated;

create function mc_internal.policy_announcement() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.active then insert into public.community_notices(recipient,actor,kind,headline,detail)
 select id,id,'policy','Updated MultiCata policies','Review the current Terms, Rules and Privacy Policy in Settings.' from auth.users;end if;
 return new;
end $$;
create trigger policy_change after insert or update of active on mc_internal.policy_versions for each row when (new.active) execute function mc_internal.policy_announcement();

-- Provision ANNOUNCEMENT_WORKER_SECRET in Edge and the matching announcement_worker_secret
-- in Vault. Database operators explicitly enable the dispatcher after configuring the sender.
create function mc_internal.dispatch_mail() returns void language plpgsql security definer set search_path='' as $$
declare token text;
begin
 if exists(select from mc_internal.mail_backoff where resume_at>now()) then return;end if;
 if not exists(select from mc_internal.mail_queue q join public.member_preferences p on p.member=q.member
 where p.announcement_email and q.delivered_at is null and (q.claimed_at is null or q.claimed_at<now()-interval '2 minutes')
 and (q.started_at is null or q.started_at>now()-interval '23 hours')) then return;end if;
 select decrypted_secret into strict token from vault.decrypted_secrets where name='announcement_worker_secret';
 perform net.http_post(url:='https://ncmizvdipzjwiknslohn.supabase.co/functions/v1/announcement-mail',
 headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),body:='{}'::jsonb);
end $$;
create function mc_internal.set_mail_dispatch(enabled boolean) returns void language plpgsql security definer set search_path='' as $$
declare job bigint;begin
 for job in select jobid from cron.job where jobname='mc-announcement-mail' loop perform cron.unschedule(job);end loop;
 if enabled then
 if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then raise exception 'Configure Vault and pg_net first';end if;
 perform cron.schedule('mc-announcement-mail','* * * * *','select mc_internal.dispatch_mail()');
 end if;
end $$;
revoke all on function mc_internal.dispatch_mail(),mc_internal.set_mail_dispatch(boolean) from public,anon,authenticated;

commit;
