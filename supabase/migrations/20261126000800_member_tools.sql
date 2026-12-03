begin;

create function public.publish_post_draft(target uuid,body text,extras jsonb) returns void language plpgsql security invoker set search_path='' as $$
begin
 delete from public.creator_drafts where id=target and kind='post' and owner=auth.uid();
 if not found then raise exception 'Draft unavailable';end if;
 insert into public.posts(user_id,content,track,track_id,image_path) values(auth.uid(),body,extras->>'track',(extras->>'track_id')::uuid,extras->>'image_path');
end $$;
create table public.member_preferences(
 member uuid primary key default auth.uid() references auth.users on delete cascade,
 likes boolean not null default true, replies boolean not null default true, followers boolean not null default true,
 messages boolean not null default true, announcement_email boolean not null default false
);
alter table public.member_preferences enable row level security;
revoke all on public.member_preferences from public,anon,authenticated;
grant select,insert(likes,replies,followers,messages,announcement_email),update(likes,replies,followers,messages,announcement_email) on public.member_preferences to authenticated;
create policy own_preferences on public.member_preferences for all using(member=auth.uid()) with check(member=auth.uid());
create table mc_internal.policy_versions(version text primary key,active boolean not null);
insert into mc_internal.policy_versions values('0.7',false);
create unique index current_policy on mc_internal.policy_versions(active) where active;
create table mc_internal.consents(member uuid references auth.users on delete cascade,version text references mc_internal.policy_versions,
 accepted_at timestamptz not null default now(),primary key(member,version));
create function public.policy_status() returns table(version text,accepted boolean) language sql stable security definer set search_path='' as $$
 select p.version,exists(select from mc_internal.consents c where c.member=auth.uid() and c.version=p.version) from mc_internal.policy_versions p where active
$$;
create function public.accept_policy(revision text,age_ok boolean,accepted boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or age_ok is distinct from true or accepted is distinct from true or not exists(select from mc_internal.policy_versions where active and version=revision) then raise exception 'Review the current policies and confirm your age.';end if;
 insert into mc_internal.consents(member,version) values(auth.uid(),revision) on conflict do nothing;
end $$;
alter table public.community_notices add column headline text,add column detail text;
create unique index welcome_once on public.community_notices(recipient) where kind='welcome';
create function mc_internal.member_joined() returns trigger language plpgsql security definer set search_path='' as $$
declare current_version text;begin
 select version into current_version from mc_internal.policy_versions where active;
 if current_version is not null and (new.raw_user_meta_data->>'policy_version' is distinct from current_version or new.raw_user_meta_data->'age_13' is distinct from 'true'::jsonb or new.raw_user_meta_data->'terms' is distinct from 'true'::jsonb) then raise exception 'Confirm age and accept current policies.';end if;
 if current_version is not null then insert into mc_internal.consents(member,version) values(new.id,current_version);end if;
 insert into public.member_preferences(member,announcement_email) values(new.id,coalesce(new.raw_user_meta_data->'announcement_email'='true'::jsonb,false));
 insert into public.community_notices(recipient,actor,kind,headline) values(new.id,new.id,'welcome','Welcome to MultiCata!') on conflict do nothing;
 return new;
end $$;
create trigger mc_member_joined after insert on auth.users for each row execute function mc_internal.member_joined();
insert into public.member_preferences(member) select id from auth.users on conflict do nothing;
create table mc_internal.member_actions(id bigint generated always as identity primary key,member uuid references auth.users on delete set null,
 actor uuid,kind text not null,reason text not null,created_at timestamptz default now(),until_at timestamptz);
create table mc_internal.restrictions(member uuid primary key references auth.users on delete cascade,until_at timestamptz not null);
create table mc_internal.deletion_requests(member uuid primary key references auth.users on delete cascade,started_at timestamptz default now());
create function mc_internal.check_member_write() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null then perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,44));end if;
 if auth.uid() is not null and (not exists(select from auth.users where id=auth.uid()) or exists(select from mc_internal.restrictions where member=auth.uid() and until_at>now()) or exists(select from mc_internal.deletion_requests where member=auth.uid())) then raise exception 'This account cannot post. Use Contact for assistance.' using errcode='42501';end if;
 if auth.uid() is not null and exists(select from public.policy_status() where not accepted) then raise exception 'Review the updated policies in Settings.' using errcode='42501';end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
do $$declare t regclass;begin foreach t in array array['public.posts'::regclass,'public.messages','public.private_messages','public.articles','public.tracks','public.releases','public.profiles','public.community_comments','public.follows','public.music_votes','public.music_favorites','public.writing_votes','public.creator_drafts','storage.objects'] loop
 execute format('create trigger member_write_guard before insert or update or delete on %s for each row execute function mc_internal.check_member_write()',t);
end loop;end $$;
create function public.moderate_member(target uuid,action text,note text,until_at timestamptz default null) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.support_moderator() or target=auth.uid() or not exists(select from auth.users where id=target) then raise exception 'Action unavailable' using errcode='42501';end if;
 if action not in ('Warning','Temporary suspension','Permanent ban','Lift suspension') or length(trim(note)) not between 1 and 1000 or (action='Temporary suspension' and (until_at is null or until_at<=now() or not isfinite(until_at))) then raise exception 'Check action, reason and end date';end if;
 if action in ('Temporary suspension','Permanent ban') then insert into mc_internal.restrictions values(target,case when action='Permanent ban' then 'infinity'::timestamptz else until_at end)
 on conflict(member) do update set until_at=excluded.until_at;
 elsif action='Lift suspension' then delete from mc_internal.restrictions where member=target;end if;
 insert into mc_internal.member_actions(member,actor,kind,reason,until_at) values(target,auth.uid(),action,trim(note),until_at);
 insert into public.community_notices(recipient,actor,kind,headline,detail) values(target,target,'moderation',action,trim(note));
end $$;
create table mc_internal.reports(id uuid primary key default gen_random_uuid(),reporter uuid references auth.users on delete set null,
 kind text not null,target uuid not null,reason text not null,explanation text,evidence text,received_at timestamptz not null default now(),resolved_at timestamptz,resolved_by uuid,
 unique(reporter,kind,target));
create function public.report_content(kind text,target uuid,reason text,explanation text default '') returns void language plpgsql security definer set search_path='' as $$
declare owner_id uuid; sample text;begin
 if auth.uid() is null or reason is null or length(trim(reason)) not between 1 and 500 or length(explanation)>1500 then raise exception 'Choose a reason.';end if;
 case kind when 'message' then select sender,body into owner_id,sample from public.private_messages where id=target and auth.uid() in(sender,recipient);
 when 'article' then select author,title into owner_id,sample from public.articles where id=target and published;
 when 'post' then select user_id,content into owner_id,sample from public.posts where id=target;
 when 'profile' then select user_id,username into owner_id,sample from public.profiles where user_id=target order by id limit 1;
 when 'music' then select user_id,title into owner_id,sample from public.tracks where id=target;
 when 'release' then select creator,title into owner_id,sample from public.releases where id=target;
 when 'comment' then select c.author,c.body into owner_id,sample from public.community_comments c where c.id=target and (c.article_id is null or exists(select from public.articles a where a.id=c.article_id and a.published)) and public.mc_available(public.mc_target_owner(c.record_id,c.post_id,c.profile_user));
 else raise exception 'Unknown report type';end case;
 if owner_id is null or (kind<>'message' and not public.mc_available(owner_id)) then raise exception 'Content unavailable';end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,43));
 if (select count(*) from mc_internal.reports r where r.reporter=auth.uid() and received_at>now()-interval '1 minute')>=8 then raise exception 'Try again later';end if;
 insert into mc_internal.reports(reporter,kind,target,reason,explanation,evidence) values(auth.uid(),kind,target,trim(reason),trim(explanation),left(sample,3000)) on conflict do nothing;
end $$;
insert into mc_internal.reports(reporter,kind,target,reason,evidence,received_at)
 select r.reporter,'message',m.id,r.reason,m.body,r.created_at from public.message_reports r join public.private_messages m on m.id=r.message_id on conflict do nothing;
insert into mc_internal.reports(reporter,kind,target,reason,received_at)
 select reporter,case when article is null then 'comment' else 'article' end,coalesce(article,entry),reason,now() from public.writing_reports on conflict do nothing;
create function public.review_cases(section text,offset_rows integer default 0) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rows jsonb;begin if not public.support_moderator() then raise exception 'Moderator required' using errcode='42501';end if;
 if section='Reports' then select jsonb_agg(to_jsonb(q)) into rows from (select id,kind,target,reason,explanation,evidence,received_at from mc_internal.reports where resolved_at is null order by received_at,id limit 25 offset greatest(0,offset_rows))q;
 elsif section='Suspended users' then select jsonb_agg(to_jsonb(q)) into rows from (select member,until_at from mc_internal.restrictions where until_at>now() order by member limit 25 offset greatest(0,offset_rows))q;
 elsif section='History' then select jsonb_agg(to_jsonb(q)) into rows from (select member,actor,kind,reason,created_at from mc_internal.member_actions union all select null,resolved_by,'Report resolved',kind,resolved_at from mc_internal.reports where resolved_at is not null order by created_at desc limit 25 offset greatest(0,offset_rows))q;
 elsif section in ('Contact','Appeals') then select jsonb_agg(to_jsonb(q)) into rows from (select id,topic,body,reply_to,received_at from mc_internal.support_cases where resolved_at is null and (section='Contact' or topic='Appeal a ban') order by received_at,id limit 25 offset greatest(0,offset_rows))q;
 else raise exception 'Unknown section';end if;return coalesce(rows,'[]');end $$;
create function public.resolve_report(ticket uuid) returns void language plpgsql security definer set search_path='' as $$begin
 if not public.support_moderator() then raise exception 'Moderator required';end if;
 update mc_internal.reports set resolved_at=now(),resolved_by=auth.uid() where id=ticket and resolved_at is null;
end $$;
revoke all on function public.publish_post_draft(uuid,text,jsonb),public.accept_policy(text,boolean,boolean),public.moderate_member(uuid,text,text,timestamptz),public.report_content(text,uuid,text,text),public.review_cases(text,integer),public.resolve_report(uuid) from public,anon;
grant execute on function public.publish_post_draft(uuid,text,jsonb),public.accept_policy(text,boolean,boolean),public.moderate_member(uuid,text,text,timestamptz),public.report_content(text,uuid,text,text),public.review_cases(text,integer),public.resolve_report(uuid) to authenticated;

create policy music_vote_availability on public.music_votes as restrictive for all to authenticated
 using(public.mc_available(public.mc_target_owner(record_id,null,null))) with check(public.mc_available(public.mc_target_owner(record_id,null,null)));
create policy music_save_availability on public.music_favorites as restrictive for all to authenticated
 using(public.mc_available(public.mc_target_owner(record_id,null,null))) with check(public.mc_available(public.mc_target_owner(record_id,null,null)));
create function mc_internal.bridge_report() returns trigger language plpgsql security definer set search_path='' as $$begin
 if tg_table_name='message_reports' then perform public.report_content('message',new.message_id,new.reason,'');
 else perform public.report_content(case when new.article is null then 'comment' else 'article' end,coalesce(new.article,new.entry),new.reason,'');end if;
 return new;
end $$;
create trigger review_legacy_message after insert on public.message_reports for each row execute function mc_internal.bridge_report();
create trigger review_legacy_writing after insert on public.writing_reports for each row execute function mc_internal.bridge_report();

commit;
