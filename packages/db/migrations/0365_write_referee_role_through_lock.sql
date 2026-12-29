-- 0365: one referee is changed on a locked board, and the lock stays (UX U4, the review of 2026-12-28).
--
-- THE STORY. Saturday, 11:00. The referees are locked and told. Paul twists an ankle, and Marie gives his
-- Pool to Marc from the Live board. The API unlocked the Event, wrote, and locked again, in three calls. A
-- call that failed after the write left every crew of the Event unlocked, and an unlocked duty rings for
-- nobody (ruling 220). A "starting soon" that fired in between was lost for good.
--
-- WHAT CHANGES. One function, no table and no row. `write_referee_role_through_lock` takes the arguments of
-- `write_referee_role` (0336) and answers its words. In one transaction it opens the locked duties, calls
-- it, and locks them again, with every duty that the write made. Nobody ever reads an open board, and a
-- failure anywhere puts everything back. On a board that is not locked it is `write_referee_role`: the
-- duties stay open. A duty that was open beside locked ones stays open.
--
-- THE RACES. It takes the Event's duties lock first, as `write_referee_role` does (the same session takes it
-- twice without waiting), so the other writes of a crew run before it or after it. The lock and the unlock
-- of the board take no such lock (named in 0336). An Unlock that commits first leaves no locked duty for
-- the first statement here to open, so none is locked again: that statement is the one that names them. An
-- Unlock that comes second waits for the rows held here, but cannot see the ones this makes: it asks again
-- until nothing is left (`RefereeLockService.unlock`).
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As 0336: SECURITY INVOKER, search_path pinned, closed to PUBLIC and to the two web roles by name,
-- granted to the service role, the API's.

create or replace function public.write_referee_role_through_lock(
  p_event_id            uuid,
  p_role                text,
  p_other_roles         text[],
  p_pool_id             uuid,
  p_match_ids           uuid[],
  p_waiting_only        boolean,
  p_person_id           uuid,
  p_replaced_person_ids uuid[],
  p_seen_row_ids        uuid[],
  p_conflicts           jsonb
)
returns text
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_locked uuid[];
  v_open   uuid[];
  v_said   text;
begin
  perform pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id::text, 0));

  with opened as (
    update public.referee_assignments r
       set status = 'assigned'
     where r.event_id = p_event_id
       and r.status = 'confirmed'
    returning r.id
  )
  select coalesce(array_agg(o.id), '{}') into v_locked from opened o;

  select coalesce(array_agg(r.id), '{}')
    into v_open
    from public.referee_assignments r
   where r.event_id = p_event_id
     and r.status = 'assigned'
     and r.id <> all (v_locked);

  v_said := public.write_referee_role(
    p_event_id, p_role, p_other_roles, p_pool_id, p_match_ids, p_waiting_only,
    p_person_id, p_replaced_person_ids, p_seen_row_ids, p_conflicts);

  if cardinality(v_locked) > 0 then
    update public.referee_assignments r
       set status = 'confirmed'
     where r.event_id = p_event_id
       and r.status = 'assigned'
       and r.id <> all (v_open);
  end if;

  return v_said;
end;
$$;

comment on function public.write_referee_role_through_lock(uuid, text, text[], uuid, uuid[], boolean, uuid, uuid[], uuid[], jsonb) is
  'write_referee_role on a locked board: the locked duties and the new ones are locked when it ends, in one transaction (0365).';

revoke all on function public.write_referee_role_through_lock(uuid, text, text[], uuid, uuid[], boolean, uuid, uuid[], uuid[], jsonb)
  from public;
-- Named explicitly: the image grants EXECUTE to these two by name (see 0184).
revoke execute on function public.write_referee_role_through_lock(uuid, text, text[], uuid, uuid[], boolean, uuid, uuid[], uuid[], jsonb)
  from anon, authenticated;
grant execute on function public.write_referee_role_through_lock(uuid, text, text[], uuid, uuid[], boolean, uuid, uuid[], uuid[], jsonb)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (
    select 1 from pg_proc p
     where p.oid = to_regprocedure('public.write_referee_role_through_lock(uuid, text, text[], uuid, uuid[], boolean, uuid, uuid[], uuid[], jsonb)')
       and p.provolatile = 'v'
       and not p.prosecdef
       and p.proconfig = array['search_path=public, pg_catalog']
       and not has_function_privilege('anon', p.oid, 'execute')
       and not has_function_privilege('authenticated', p.oid, 'execute')
       and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0365: write_referee_role_through_lock is missing, is not VOLATILE or SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
