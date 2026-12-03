begin;

-- The public receiver needs one timeline and its next boundary. Only the full view needs ballot and history rows.
create function mc_radio.snapshot(detailed boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; t timestamptz;
begin
 perform pg_advisory_xact_lock(20945,1);
 t:=clock_timestamp();
 if not mc_radio.advance(t) then
  return jsonb_build_object('recovering',true,'server_time',t,'votes','[]'::jsonb,'scheduled','[]'::jsonb,'history','[]'::jsonb);
 end if;
 select jsonb_build_object('server_time',t,'manual',s.manual,'current',to_jsonb(h),'round',s.round_id,
  'votes',case when detailed then coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'artist',a.artist,
   'count',(select count(*) from mc_radio.votes where round_id=s.round_id and asset=a.id),
   'selected',exists(select from mc_radio.votes where round_id=s.round_id and member=auth.uid() and asset=a.id)) order by i.n)
   from unnest(s.candidates) with ordinality i(id,n) join mc_radio.assets a on a.id=i.id where a.approved),'[]') else '[]'::jsonb end,
  'history',case when detailed then coalesce((select jsonb_agg(to_jsonb(r) order by id desc) from
    (select * from mc_radio.history where id is distinct from s.current_id order by id desc limit 6) r),'[]') else '[]'::jsonb end,
  'up_next',(select a.title from mc_radio.queue q join mc_radio.assets a on a.id=q.asset and a.approved
    where q.due is null or q.due<=least(h.ends,(select min(due) from mc_radio.queue where timing='exact' and due>h.started))
    order by case q.timing when 'exact' then 0 when 'after' then 1 else 2 end,q.due,q.position,q.id limit 1),
  'scheduled',coalesce((select jsonb_agg(jsonb_build_object('title',a.title,'timing',q.timing,'due',q.due) order by q.due,q.id)
   from mc_radio.queue q join mc_radio.assets a on a.id=q.asset where due is not null and (detailed or (q.timing='exact' and q.due=(select min(n.due) from mc_radio.queue n where n.timing='exact' and n.due>t)))),'[]'))
 into result from mc_radio.station s left join mc_radio.history h on h.id=s.current_id;
 return result;
end$$;
revoke all on function mc_radio.snapshot(boolean) from public,anon,authenticated;
create or replace function public.radio_state() returns jsonb language sql security definer set search_path='' as $$
 select mc_radio.snapshot(true)
$$;
create function public.radio_preview() returns jsonb language sql security definer set search_path='' as $$
 select mc_radio.snapshot(false)
$$;
revoke all on function public.radio_preview() from public;
grant execute on function public.radio_preview() to anon,authenticated;

commit;
