begin;

-- Use the same atomic, per-member counter as comments, follows and votes.
create trigger private_message_limit before insert on public.private_messages
for each row when (auth.uid() is not null) execute function public.mc_limit('30');

commit;
