-- 0338: auto-assign writes its plan in one transaction, on the duties it was made on (slice S8,
-- rulings 1065 and 1072).
--
-- THE STORY. Marie clicks "Apply". The API deleted every automatic duty, then inserted the new ones,
-- in two calls. When the second one failed, the Event had no automatic referee left. And nothing held
-- the Event's duties between its read and its write: Zoé, put on three empty bouts a second before,
-- got a second person beside her.
--
-- WHAT CHANGES. One function; no table, no row.
--   `replace_auto_referees(p_event_id, p_seen_row_ids, p_waiting_match_ids, p_replaced_row_ids, p_rows)`
--   takes the duties `p_replaced_row_ids` off and writes `p_rows`, `[{person_id, role, pool_id,
--   match_id}]`, as automatic duties: one row on a whole Pool, or one on a bout. It answers a word, and
--   writes nothing unless it is `done`:
--     `locked`: the Event holds a confirmed duty;
--     `stale`: the Pool and bout duties of the Event are not `p_seen_row_ids`, those the plan was made
--     on: somebody wrote one, or took one off, since;
--     `changed`: the units of the plan are not those it was made on. `p_waiting_match_ids` holds every
--     live bout of every unit it staffs: one of them is gone, is voided, or has started, or one of
--     their Pools has a live bout that is not in the list.
--   A bout's row of a role hides the Pool's (`winningAssignmentRows`): where a bout row is written in a
--   Pool, whoever holds that role on the whole Pool becomes its holder bout by bout first
--   (`spread_pool_referees`, 0336).
--
-- "Started" is `running`, `paused` or `completed` (`FOUGHT_STATUSES`, `matches/fought-match.ts`). A
-- voided bout is no bout.
--
-- THE RACES. It takes the transaction lock of 0312 on the Event's duties first, as 0336 does, so the
-- doors that write a referee, the worker's swap and two Applies run one at a time per Event. Then it
-- holds the plan's bouts: a Start being saved is waited for, and read. Named, not closed: the lock of
-- the referee board (ADR-019) does not take this lock; and a bout that gets another time in the same
-- instant is not seen here (the API made the plan just before).
--
-- WHAT DOES NOT CHANGE. `referee_assignments`, its rules and its grants; 0312's and 0336's functions.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As 0207, 0312 and 0336: SECURITY INVOKER, search_path pinned, closed to PUBLIC and to the two web
-- roles by name (0184), granted to the service role, the API's.

create or replace function public.replace_auto_referees(
  p_event_id          uuid,
  p_seen_row_ids      uuid[],
  p_waiting_match_ids uuid[],
  p_replaced_row_ids  uuid[],
  p_rows              jsonb
)
returns text
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_pool_ids uuid[];
  v_spread   record;
begin
  perform pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id::text, 0));

  if exists (select 1 from public.referee_assignments r
              where r.event_id = p_event_id
                and r.status = 'confirmed'
                and r.scope_type in ('pool', 'match')) then
    return 'locked';
  end if;

  if (select coalesce(array_agg(r.id order by r.id), '{}')
        from public.referee_assignments r
       where r.event_id = p_event_id
         and r.scope_type in ('pool', 'match'))
     is distinct from
     (select coalesce(array_agg(seen.id order by seen.id), '{}')
        from unnest(p_seen_row_ids) as seen(id)) then
    return 'stale';
  end if;

  -- The Pools of the plan: those of its bouts, and one with no bout that gets a crew.
  select coalesce(array_agg(distinct plan.pool_id), '{}') into v_pool_ids
    from (select m.pool_id from public.matches m where m.id = any (p_waiting_match_ids)
          union all
          select w.pool_id from jsonb_to_recordset(p_rows) as w(pool_id uuid)) as plan
   where plan.pool_id is not null;

  perform 1 from public.matches m
    where m.id = any (p_waiting_match_ids) or m.pool_id = any (v_pool_ids)
    order by m.id for share;

  if exists (select 1
               from unnest(p_waiting_match_ids) as asked(id)
               left join public.matches m
                 on m.id = asked.id
                and m.status not in ('running', 'paused', 'completed', 'voided')
              where m.id is null)
     or exists (select 1
                  from public.matches m
                 where m.pool_id = any (v_pool_ids)
                   and m.status <> 'voided'
                   and m.id <> all (p_waiting_match_ids)) then
    return 'changed';
  end if;

  delete from public.referee_assignments r
   where r.event_id = p_event_id
     and r.id = any (p_replaced_row_ids);

  for v_spread in
    select distinct m.pool_id, w.role
      from jsonb_to_recordset(p_rows) as w(role text, match_id uuid)
      join public.matches m on m.id = w.match_id
     where m.pool_id is not null
  loop
    perform public.spread_pool_referees(p_event_id, v_spread.pool_id, v_spread.role);
  end loop;

  insert into public.referee_assignments
    (event_id, person_id, scope_type, pool_id, match_id, role, status, auto_assigned, conflicts_jsonb)
  select p_event_id, w.person_id, case when w.match_id is null then 'pool' else 'match' end,
         w.pool_id, w.match_id, w.role, 'assigned', true, '[]'::jsonb
    from jsonb_to_recordset(p_rows) as w(person_id uuid, role text, pool_id uuid, match_id uuid);

  return 'done';
end;
$$;

comment on function public.replace_auto_referees(uuid, uuid[], uuid[], uuid[], jsonb) is
  'Auto-assign takes its old duties off and writes the new ones, in one transaction: done, locked, stale or changed (0338).';

revoke all on function public.replace_auto_referees(uuid, uuid[], uuid[], uuid[], jsonb) from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.replace_auto_referees(uuid, uuid[], uuid[], uuid[], jsonb)
  from anon, authenticated;

grant execute on function public.replace_auto_referees(uuid, uuid[], uuid[], uuid[], jsonb)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (
    select 1 from pg_proc p
     where p.oid = to_regprocedure('public.replace_auto_referees(uuid, uuid[], uuid[], uuid[], jsonb)')
       and p.provolatile = 'v'
       and not p.prosecdef
       and p.proconfig = array['search_path=public, pg_catalog']
       and not has_function_privilege('anon', p.oid, 'execute')
       and not has_function_privilege('authenticated', p.oid, 'execute')
       and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0338: replace_auto_referees is missing, is not VOLATILE or SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
