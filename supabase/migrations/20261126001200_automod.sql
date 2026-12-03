begin;

-- Submission-time checks only. Internal tables inherit no browser access.
create table mc_internal.automod_rules(rule text primary key, enabled boolean not null default true);
insert into mc_internal.automod_rules(rule) values
 ('Discriminatory slurs'),('Blocked domains'),('Suspicious links'),('Threats and harassment'),('Duplicate spam'),('Posting bursts'),('Rapid account activity');
create table mc_internal.automod_domains(host text primary key);
-- DOJ seizure notices, February 2024 (Warzone) and March 2023 (NetWire).
insert into mc_internal.automod_domains values ('warzone.ws'),('worldwiredlabs.com');

create table mc_internal.automod_events(
 id bigint generated always as identity primary key, happened timestamptz not null default now(),
 member uuid references auth.users on delete cascade, actor uuid references auth.users on delete set null,
 source text, target text, reason text not null, action text not null,
 priority boolean not null default false, pending boolean not null default false, sample text);
create index automod_pending on mc_internal.automod_events(priority desc,id desc) where pending;
create unique index automod_open_flag on mc_internal.automod_events(source,target,reason) where pending;
create table mc_internal.automod_limits(member uuid primary key references auth.users on delete cascade,
 expires timestamptz not null, reason text not null);
-- Only recent posting times and one-way signatures, with at most 32 samples per account.
create table mc_internal.automod_activity(member uuid primary key references auth.users on delete cascade,
 times timestamptz[] not null, signatures text[] not null);
revoke all on mc_internal.automod_rules,mc_internal.automod_domains,mc_internal.automod_events,
 mc_internal.automod_limits,mc_internal.automod_activity from public,anon,authenticated;

create function mc_internal.automod_flag(who uuid,src text,item text,why text,urgent boolean,excerpt text)
returns void language sql set search_path='' as $$
 insert into mc_internal.automod_events(member,source,target,reason,action,priority,pending,sample)
 values(who,src,item,why,'Flagged for review',urgent,true,left(excerpt,320))
 on conflict(source,target,reason) where pending do update set sample=excluded.sample
$$;

create function mc_internal.automod_submission() returns trigger language plpgsql security definer set search_path='' as $$
declare
 r jsonb:=to_jsonb(new); prior jsonb:=to_jsonb(old); who uuid:=auth.uid(); body text; normalized text;
 item text:=r->>'id'; active text[]; field text; link_match text[]; hostname text; encoded text; octet integer;
 signature text; n int; duplicates int; deadline timestamptz; message text; changed boolean:=false;
begin
 if tg_table_name='articles' and not (r->>'published')::boolean then return new;end if;
 foreach field in array tg_argv loop
   changed:=changed or r->field is distinct from prior->field;
   body:=concat_ws(E'\n',body,r->>field);
 end loop;
 if tg_op='UPDATE' and not changed and not(tg_table_name='articles' and prior->>'published'='false') then return new;end if;
 -- Auth's signup trigger creates public usernames before a session exists.
 if who is null and tg_table_name='profiles' then who:=(r->>'user_id')::uuid;end if;
 if who is null then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended(who::text,44));
 select expires into deadline from mc_internal.automod_limits where member=who and expires>now();
 if found then raise exception 'AutoMod: Posting is paused until % UTC for repeated spam. You can appeal through Contact.',to_char(deadline at time zone 'UTC','YYYY-MM-DD HH24:MI');end if;
 select array_agg(rule) into active from mc_internal.automod_rules where enabled;
 normalized:=lower(normalize(translate(body,chr(8203)||chr(65279),''),NFKC));
 -- High-confidence English terms match whole words. Ambiguous nouns require a directed insult.
 if 'Discriminatory slurs'=any(active) and normalized ~
   '\m(niggers?|faggots?|kikes?|spics?|ragheads?|towelheads?|wetbacks?|beaners?|sandniggers?|you (chink|gook|retard)s?)\M' then
   raise exception 'AutoMod: Remove the discriminatory slur before publishing. Use Contact if this was a mistake.';
 end if;
 if ('Blocked domains'=any(active) or 'Suspicious links'=any(active)) then
   -- Extract the authority only. Never open a URL, resolve DNS or fetch media.
   for link_match in select regexp_matches(normalized,
     '(?:(?:\mhttps?://|//)([^/\\?#[:space:]<>"\]\)]+)|\m((?:[a-z0-9-]+\.)+[a-z]{2,63})\M)(?:[/?#][^[:space:]<>"\]\)]*)?','g') loop
     hostname:=rtrim(split_part(regexp_replace(coalesce(link_match[1],link_match[2]),'^.*@',''),':',1),'.:,;!');
     if length(hostname)<=765 and strpos(hostname,'%')>0 then
       for encoded in select distinct m[1] from regexp_matches(hostname,'%([0-9a-f]{2})','g') m loop
         octet:=get_byte(decode(encoded,'hex'),0);
         if octet between 45 and 122 then hostname:=replace(hostname,'%'||encoded,lower(chr(octet)));end if;
       end loop;
       hostname:=rtrim(hostname,'.');
     end if;
     if 'Blocked domains'=any(active) and exists(select from mc_internal.automod_domains
       where hostname=host or right(hostname,length(host)+1)='.'||host) then
       raise exception 'AutoMod: This submission links to a blocked domain. Remove the link or appeal through Contact.';
     end if;
     if 'Suspicious links'=any(active) and (link_match[1] like '%@%' or hostname ~ '(^|\.)(bit\.ly|tinyurl\.com|t\.co)$|(^|\.)xn--|^[0-9]+(\.[0-9]+){3}$') then
       perform mc_internal.automod_flag(who,tg_table_name,item,'Link needs review',false,hostname);
     end if;
   end loop;
 end if;
 if 'Threats and harassment'=any(active) then
   message:=substring(normalized from '\m((?:i will|i''ll|i am going to|i''m going to|we will) (?:kill|hurt|attack) you|you deserve to die|nobody wants you here|go kill yourself)\M');
   if message is not null then perform mc_internal.automod_flag(who,tg_table_name,item,'Possible threat or harassment',true,
     substring(normalized from greatest(1,strpos(normalized,message)-120) for 320));end if;
 end if;
 if tg_op='INSERT' and tg_table_name in ('posts','messages','community_comments') and
 ('Duplicate spam'=any(active) or 'Posting bursts'=any(active)) then
   signature:=md5(trim(regexp_replace(normalized,'[[:space:]]+',' ','g')));
   insert into mc_internal.automod_activity as a values(who,array[clock_timestamp()],array[signature])
   on conflict(member) do update set times=(a.times||excluded.times)[greatest(1,cardinality(a.times)-30):],
    signatures=(a.signatures||excluded.signatures)[greatest(1,cardinality(a.signatures)-30):];
   select count(*),count(*) filter(where sig=signature) into n,duplicates from mc_internal.automod_activity a,
    lateral unnest(a.times,a.signatures) as hits(at,sig) where a.member=who and at>clock_timestamp()-interval '60 seconds';
   if 'Duplicate spam'=any(active) and duplicates>=3 and length(trim(normalized))>=24 then
     message:='Three matching public submissions within one minute';
     insert into mc_internal.automod_limits values(who,now()+interval '10 minutes',message)
       on conflict(member) do update set expires=excluded.expires,reason=excluded.reason;
     insert into mc_internal.automod_events(member,source,target,reason,action) values(who,tg_table_name,item,message,'Posting paused for 10 minutes');
     insert into public.community_notices(recipient,actor,kind,headline,detail) values(who,who,'moderation','Posting paused for 10 minutes',message||'. Appeal through Contact.');
   elsif 'Posting bursts'=any(active) and n=20 then
     perform mc_internal.automod_flag(who,tg_table_name,item,'High posting volume across community submissions',false,null);
   end if;
 end if;
 return new;
end $$;

create trigger automod after insert or update on public.posts for each row execute function mc_internal.automod_submission('content');
create trigger automod after insert or update on public.messages for each row execute function mc_internal.automod_submission('message');
create trigger automod after insert or update on public.community_comments for each row execute function mc_internal.automod_submission('body');
create trigger automod after insert or update on public.profiles for each row execute function mc_internal.automod_submission('username','display_name','bio','social_links');
create trigger automod after insert or update on public.articles for each row execute function mc_internal.automod_submission('title','body','topic','series','summary','feature_note');
create trigger automod after insert or update on public.releases for each row execute function mc_internal.automod_submission('title','description');
create trigger automod after insert or update on public.tracks for each row execute function mc_internal.automod_submission('title','description','credits','release_name');

-- Operates only on reports intentionally submitted for review. Never reads a private inbox.
create function mc_internal.automod_safety_report() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.reason ~* '\m(threats?|grooming|sexual solicitation|immediate danger|exploitation|serious safety)\M' then
   perform mc_internal.automod_flag(null,'report',new.id::text,'Serious safety report awaiting review',true,new.reason);
 end if;
 return new;
end $$;
revoke all on function mc_internal.automod_safety_report() from public,anon,authenticated;
create trigger automod_safety after insert on mc_internal.reports for each row execute function mc_internal.automod_safety_report();

-- Reuse rate counters. Only threshold crossings invoke the function; no private-message fields are read.
create function mc_internal.automod_rate_flag() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid()=new.owner and exists(select from mc_internal.automod_rules where rule='Rapid account activity' and enabled) then
  perform mc_internal.automod_flag(new.owner,'account',new.owner::text,'High one-minute activity: '||new.action,false,new.n||' actions in one minute');
 end if;
 return new;
end $$;
revoke all on function mc_internal.automod_rate_flag() from public,anon,authenticated;
create trigger automod_rate after insert or update on public.community_limits for each row
 when ((new.action in ('private_messages','follows') and new.n=25) or (new.action in ('music_votes','writing_votes') and new.n=75))
 execute function mc_internal.automod_rate_flag();

create function public.automod_queue(section text,offset_rows integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb; skip int:=greatest(offset_rows,0);begin
 if not public.support_moderator() then raise exception 'Moderator required' using errcode='42501';end if;
 if section='Rules' then select jsonb_agg(to_jsonb(r) order by rule) into result from mc_internal.automod_rules r;
 elsif section='Blocked domains' then select jsonb_agg(to_jsonb(r)) into result from
  (select host from mc_internal.automod_domains order by host limit 25 offset skip) r;
 elsif section='Restrictions' then select jsonb_agg(to_jsonb(r)) into result from
  (select member,expires,reason from mc_internal.automod_limits where expires>now() order by expires desc,member limit 25 offset skip) r;
 elsif section in ('Flags','History') then select jsonb_agg(to_jsonb(r)) into result from
  (select id,happened,member,actor,source,target,reason,action,priority from mc_internal.automod_events
    where section='History' or pending order by (section='Flags' and priority) desc,id desc limit 25 offset skip) r;
 else raise exception 'Unknown AutoMod section';end if;
 return coalesce(result,'[]');
end $$;

create function public.automod_review(task text,subject text,desired boolean default null) returns text
language plpgsql security definer set search_path='' as $$
declare changed int; why text; who uuid; src text; item text;begin
 if not public.support_moderator() then raise exception 'Moderator required' using errcode='42501';end if;
 if task='Evidence' then
   select case when e.source='report' then concat_ws(E'\n',r.kind,r.reason,r.explanation,left(r.evidence,1500)) else e.sample end
     into why from mc_internal.automod_events e left join mc_internal.reports r on e.source='report' and r.id::text=e.target
     where e.id=subject::bigint and e.pending;
   return coalesce(why,'No text excerpt.');
 elsif task='Escalate report' then
   perform 1 from mc_internal.reports where id=subject::uuid and resolved_at is null;
   if not found then raise exception 'Report unavailable';end if;
   perform mc_internal.automod_flag(null,'report',subject,'Serious safety report awaiting review',true,null);
   src:='report';item:=subject;why:='Moved report to priority review';
 elsif task='Rule' and desired is not null then
   update mc_internal.automod_rules set enabled=desired where rule=subject and enabled<>desired;
   why:=subject||case when desired then ' enabled' else ' disabled' end;
 elsif task='Domain' and desired is not null then
   if length(subject)>253 or subject !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$' then raise exception 'Enter a domain name without a path.';end if;
   if desired then insert into mc_internal.automod_domains values(subject) on conflict do nothing;else delete from mc_internal.automod_domains where host=subject;end if;
   why:=subject||case when desired then ' blocked' else ' removed from blocked domains' end;
 elsif task in ('Dismiss','Escalate') then
   update mc_internal.automod_events set pending=(task='Escalate'),priority=(task='Escalate')
    where id=subject::bigint and pending and (task='Dismiss' or not priority) returning member,source,target into who,src,item;
   why:=task||' flag #'||subject;
 elsif task='Reverse' then
   who:=subject::uuid;perform pg_advisory_xact_lock(hashtextextended(who::text,44));
   delete from mc_internal.automod_limits where member=who and expires>now();
   if not found then return 'Already handled.';end if;
   delete from mc_internal.automod_activity where member=who;
   why:='Temporary posting restriction reversed';
 else raise exception 'Unknown AutoMod action';end if;
 get diagnostics changed=row_count;
 if changed>0 or task='Reverse' then
 insert into mc_internal.automod_events(member,actor,source,target,reason,action) values(who,auth.uid(),src,item,why,'Moderator action');end if;
 return 'Saved.';
end $$;
revoke all on function mc_internal.automod_flag(uuid,text,text,text,boolean,text),mc_internal.automod_submission(),
 public.automod_queue(text,integer),public.automod_review(text,text,boolean) from public,anon,authenticated;
grant execute on function public.automod_queue(text,integer),public.automod_review(text,text,boolean) to authenticated;

commit;
