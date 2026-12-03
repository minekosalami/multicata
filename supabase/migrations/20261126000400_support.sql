begin;

alter table public.article_moderators add constraint sole_multicata_moderator
 check(member='fd38626e-243b-43f2-aa00-365b23380bb0'::uuid);

create table mc_internal.support_cases (
 id uuid primary key default gen_random_uuid(), received_at timestamptz not null default now(),
 member uuid references auth.users(id) on delete set null, topic text not null,
 body text not null, reply_to text, resolved_at timestamptz, resolved_by uuid
);
create index support_received on mc_internal.support_cases(received_at desc);
revoke all on mc_internal.support_cases from public,anon,authenticated;

create function public.support_moderator() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(auth.uid()='fd38626e-243b-43f2-aa00-365b23380bb0' and exists(select from public.article_moderators where member=auth.uid()),false)
$$;
create function public.send_support(topic text, body text, reply_to text default '') returns uuid
language plpgsql security definer set search_path='' as $$
declare ticket uuid; contact text:=nullif(trim(reply_to),'');
begin
 if topic is null or topic not in ('Account access','Abuse or spam','Privacy','Account deletion','Copyright','General inquiry','Appeal a ban','Report a bug','Report a user or content','Security concern','Account assistance','Copyright complaint','Privacy or data request','Other')
 or body is null or length(trim(body)) not between 10 and 3000
 or (contact is not null and (length(contact)>254 or contact !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')) then raise exception 'Check the message and reply address.'; end if;
 perform pg_advisory_xact_lock(20945,9);
 if (select count(*) from mc_internal.support_cases where received_at>now()-interval '1 minute')>=20
 or (select count(*) from mc_internal.support_cases where received_at>now()-interval '1 day')>=500
 or (auth.uid() is not null and (select count(*) from mc_internal.support_cases where member=auth.uid() and received_at>now()-interval '1 minute')>=3)
 then raise exception 'Support is receiving many messages. Please try again later.'; end if;
 select id into ticket from mc_internal.support_cases c where c.member is not distinct from auth.uid()
 and c.topic=send_support.topic and c.body=trim(send_support.body) and c.reply_to is not distinct from contact
 and c.received_at>now()-interval '1 minute' and c.member is not null limit 1;
 if ticket is null then
 insert into mc_internal.support_cases(member,topic,body,reply_to) values(auth.uid(),topic,trim(body),contact) returning id into ticket;
 end if;
 return ticket;
end $$;
create function public.support_inbox(archived boolean default false, page_number integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.support_moderator() then raise exception 'Moderator required' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(items) order by items.received_at desc,items.id),'[]'::jsonb) from (select id,topic,body,reply_to,received_at,resolved_at from mc_internal.support_cases c where (c.resolved_at is not null)=archived
 order by c.received_at desc,c.id limit 25 offset greatest(0,coalesce(page_number,0))::bigint*25) items);
end $$;
create function public.resolve_support(ticket uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.support_moderator() then raise exception 'Moderator required' using errcode='42501'; end if;
 update mc_internal.support_cases set resolved_at=now(),resolved_by=auth.uid() where id=ticket and resolved_at is null;
end $$;
revoke all on function public.send_support(text,text,text),public.support_moderator(),public.support_inbox(boolean,integer),public.resolve_support(uuid) from public,anon,authenticated;
grant execute on function public.send_support(text,text,text) to anon,authenticated;
grant execute on function public.support_moderator(),public.support_inbox(boolean,integer),public.resolve_support(uuid) to authenticated;

commit;
