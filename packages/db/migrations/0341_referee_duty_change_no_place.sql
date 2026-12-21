-- 0341: a referee duty left empty because no place of its unit takes the role any more is stored as
-- such (operator ruling 1075, 2026-12-22; review mi2 of slice S8).
--
-- Staffing lost the Table place of Pool 3 after Marc was given it. Marc's name then enters a bout at
-- that time. The worker takes him off and, since no place of the Pool takes Table any more, gives the
-- duty to nobody (`takerOf`, next-clash.ts). 0312 stored that as `empty`, which the organisers read as
-- "Nobody is free: a place is empty": they would look for a free referee and an empty place that do
-- not exist. The cause cannot be worked out again when the notice is written: the duty's rows and its
-- role are gone with the swap. So it is stored, with the swap, in the same transaction.
--
-- WHAT CHANGES.
--   1. `referee_duty_changes.outcome` takes a fourth value, `no_place`. 0335's pattern: the named
--      CHECK is dropped by that name, and the widened one takes the same name. No IF EXISTS: a wrong
--      name must fail the replay, not leave the old CHECK beside the new one.
--   2. `replace_referee_duty` takes `p_no_place`: with no person and `p_no_place`, the change is
--      stored as `no_place`; with no person otherwise, `empty`, as before. A person with
--      `p_no_place` is refused (`no_place_with_person`): the worker never gives a role of no place.
--      The six-argument function is dropped: one signature, one caller (name-arrivals.service.ts).
--
-- WHAT DOES NOT CHANGE. The table's rules (RLS on, no rule, no web write, no publication), the lock
-- and the answers of the function, its body otherwise.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- No new table. The function stays SECURITY INVOKER with its search_path pinned, closed to the web
-- roles by name (0184) and granted to the service role, as 0312 made it.

alter table public.referee_duty_changes
  drop constraint referee_duty_changes_outcome_known;

alter table public.referee_duty_changes
  add constraint referee_duty_changes_outcome_known
  check (outcome in ('replaced', 'empty', 'no_place', 'started'));

drop function public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text);

create or replace function public.replace_referee_duty(
  p_event_id     uuid,
  p_row_ids      uuid[],
  p_person_id    uuid,
  p_seen_row_ids uuid[],
  p_cause        text,
  p_unit_name    text,
  p_no_place     boolean
)
returns text
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_leaving    uuid;
  v_found      integer;
  v_locked     boolean;
  v_tournament uuid;
  v_new        uuid[] := '{}';
begin
  if p_no_place and p_person_id is not null then
    raise exception 'no_place_with_person' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id::text, 0));

  perform 1
    from public.referee_assignments r
   where r.id = any (p_row_ids)
     and r.event_id = p_event_id
     for update;

  select count(*), min(r.person_id::text)::uuid, bool_or(r.status = 'confirmed')
    into v_found, v_leaving, v_locked
    from public.referee_assignments r
   where r.id = any (p_row_ids)
     and r.event_id = p_event_id;
  if v_found = 0 or v_found <> cardinality(p_row_ids) then
    return 'gone';
  end if;

  if p_person_id is not null and (
    select coalesce(array_agg(r.id order by r.id), '{}')
      from public.referee_assignments r
     where r.event_id = p_event_id
       and r.person_id = p_person_id
       and r.scope_type in ('pool', 'match')
  ) is distinct from (
    select coalesce(array_agg(seen.id order by seen.id), '{}')
      from unnest(p_seen_row_ids) as seen(id)
  ) then
    return 'stale';
  end if;

  select ph.tournament_id into v_tournament
    from public.referee_assignments r
    left join public.pools po on po.id = r.pool_id
    left join public.matches m on m.id = r.match_id
    join public.phases ph on ph.id = coalesce(po.phase_id, m.phase_id)
   where r.id = p_row_ids[1];

  if p_person_id is not null then
    with added as (
      insert into public.referee_assignments
        (event_id, person_id, scope_type, pool_id, match_id, role, status, auto_assigned,
         conflicts_jsonb)
      select r.event_id, p_person_id, r.scope_type, r.pool_id, r.match_id, r.role, r.status, true,
             '[]'::jsonb
        from public.referee_assignments r
       where r.id = any (p_row_ids)
      returning id
    )
    select array_agg(added.id) into v_new from added;
  end if;

  delete from public.referee_assignments r
   where r.id = any (p_row_ids);

  insert into public.referee_duty_changes
    (event_id, tournament_id, leaving_person_id, taking_person_id, outcome, cause, unit_name,
     first_row_id, new_row_ids, was_locked)
  values
    (p_event_id, v_tournament, v_leaving, p_person_id,
     case
       when p_person_id is not null then 'replaced'
       when p_no_place then 'no_place'
       else 'empty'
     end,
     p_cause, p_unit_name, p_row_ids[1], v_new, v_locked);

  return 'done';
end;
$$;

comment on function public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text, boolean) is
  'Replaces the referee of one duty, or leaves the place empty (no_place when no place of the unit takes the role), and stores the change, in one transaction: done, gone or stale (0312, 0341).';

revoke all on function public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text, boolean)
  from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text, boolean)
  from anon, authenticated;

grant execute on function public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text, boolean)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if (select count(*) from pg_constraint c
       where c.conrelid = 'public.referee_duty_changes'::regclass
         and c.contype = 'c'
         and pg_get_constraintdef(c.oid) like '%outcome%') <> 1
     or not exists (select 1 from pg_constraint c
                     where c.conrelid = 'public.referee_duty_changes'::regclass
                       and c.conname = 'referee_duty_changes_outcome_known'
                       and pg_get_constraintdef(c.oid) like '%no_place%') then
    raise exception '0341: referee_duty_changes must hold one outcome CHECK, and it must take no_place';
  end if;

  if to_regprocedure('public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text)') is not null then
    raise exception '0341: the six-argument replace_referee_duty is still there';
  end if;

  if not exists (
    select 1 from pg_proc p
     where p.oid = to_regprocedure('public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text, boolean)')
       and p.provolatile = 'v'
       and not p.prosecdef
       and p.proconfig = array['search_path=public, pg_catalog']
       and not has_function_privilege('anon', p.oid, 'execute')
       and not has_function_privilege('authenticated', p.oid, 'execute')
       and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0341: replace_referee_duty is missing, is not VOLATILE or SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
