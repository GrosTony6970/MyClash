-- 0350: when each safety report that nobody has handled was written, for the counts of what waits
-- for a decision: the ops dashboard's Decisions page, the morning email and the console's bell
-- (operator rulings 1617, 1619).
--
-- A person never learns that a report is about them, a super admin included (rulings 656, 692), and
-- a count one higher than the list would tell them. So the caller names everybody who will read the
-- count, and a report counts only when `fightbook_flag_shown` (0269), the one owner of that rule,
-- shows it to each of them. No reader named, or an unknown one: no row.
--
-- Dates only: no id, no name, no reason.

create or replace function public.fightbook_flags_waiting(p_callers uuid[])
returns table (created_at timestamptz)
language sql
stable
set search_path = public, pg_catalog
as $$
  select f.created_at
    from public.spar_flags f
    join public.spar_flag_admin a on a.flag_id = f.id
   where a.handled_at is null
     and cardinality(p_callers) > 0
     and not exists (
           select 1 from unnest(p_callers) as c(id)
            where not public.fightbook_flag_shown(f.id, c.id, false));
$$;

revoke all on function public.fightbook_flags_waiting(uuid[]) from public;
revoke execute on function public.fightbook_flags_waiting(uuid[]) from anon, authenticated;
grant execute on function public.fightbook_flags_waiting(uuid[]) to service_role;

-- PostgREST serves a function it knows of: without a reload a deploy over a running stack
-- answers "function not found" until its next restart, and the count reads "not read".
notify pgrst, 'reload schema';
