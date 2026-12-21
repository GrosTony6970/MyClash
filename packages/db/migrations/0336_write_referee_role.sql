-- 0336: a Pool's crew is one crew, and a bout that has started keeps its referee (slice S8, rulings
-- 1064, 1068 and 1072).
--
-- A duty has two shapes: one row on a whole Pool, or one row per bout. A screen reads a bout's crew
-- role by role: the bout's row of the role, else the Pool's (`winningAssignmentRows`).
--
-- THE STORY. Auto-assign puts Paul on Pool 3 as its director: one Pool row. On Saturday Marie gives
-- the whole Pool to Marc on the Pools page: one row per bout, and Paul's row stayed. He was still
-- booked, told and paid. And when Paul is hurt after three bouts and Marc comes in, the whole Pool
-- passed to Marc, the three bouts Paul refereed too.
--
-- WHAT CHANGES. Three functions; no table, no row.
--   1. `spread_pool_referees`: the holders of a role on a whole Pool become its holders bout by bout.
--      Each Pool row of the role becomes a row on every live bout that has no holder of its own, with
--      its status and the reasons it was confirmed over, and `auto_assigned` false: left automatic,
--      the next auto-assign would delete it. The two others call it; nothing else does.
--   2. `write_referee_role`: one person takes one role on `p_match_ids`; null clears it there.
--      `p_pool_id` says the write is Pool-wide. When the bouts are then all the live bouts of the
--      Pool, it writes ONE Pool row and every row it replaces goes, on the Pool and on its bouts.
--      Otherwise it writes bout rows, the Pool's holders spread first: a bout that is not in the list
--      (her own, or one that has started) keeps who it had. Whom she replaces
--      (`p_replaced_person_ids`): null, every holder of the role; a list, those people and nobody
--      else; an empty list, nobody (the second of two assessors). With a list, a role held bout by
--      bout stays bout by bout: a bout row hides the Pool row of its role, so a mix of the two would
--      hide one of the assessors, or bring one back on a bout she had not.
--      `p_other_roles`: the other roles of the place she takes. A place may accept a director or an
--      assessor: Marc holds it as its assessor, Zoé takes it as its director. Named among those she
--      replaces, he leaves these roles too, on the bouts asked. Left in one, he would stay booked and
--      no place would show him.
--      `p_waiting_only`: every bout asked must still wait. True for a write about a whole unit, a
--      Swiss round as much as a Pool: a bout that has started since it was judged keeps its referee.
--      False for one bout written on its own, which may have started: a correction, as before.
--      `p_seen_row_ids`: null, or every duty the server read on the unit in the roles of the place. A
--      row on the bouts asked that is not one of them came since: somebody filled an empty bout, and
--      two people would share one place.
--      It answers `done`; `locked`, when the Event holds a confirmed duty; `changed`, and nothing is
--      written, when a bout asked is no more, is not in the Pool any more, or does not wait and had
--      to; when somebody came since (`p_seen_row_ids`); and when nothing is asked: `p_match_ids` null
--      or empty, but for a whole Pool that has no live bout, whose crew is one Pool row.
--   3. `take_off_referees`: takes duties off by row. A bout that has started keeps its referee, so a
--      Pool row becomes a row on each started bout. It answers `{said, gone, stayed}`: `done` or
--      `locked`, how many rows went, how many stay on a bout that has started. When everything asked
--      has started it writes nothing.
--
-- "Started" is `running`, `paused` or `completed` (`FOUGHT_STATUSES`, `matches/fought-match.ts`). A
-- voided bout is no bout: it takes no row, and never makes a Pool started.
--
-- THE RACES. Both functions take the transaction lock of 0312 on the Event's duties first, so they
-- run one at a time per Event, and the worker's swap (0312) with them. Under READ COMMITTED each
-- statement after the lock reads what the one before committed. A Start being saved holds its bout:
-- FOR SHARE waits for it, then the status read is the one it wrote. Named, not closed: the lock of the
-- referee board (ADR-019) does not take this lock, so a confirm in the same instant can land beside a
-- write; and the checker judges before the call (ADR-016).
--
-- WHAT DOES NOT CHANGE. `referee_assignments`, its rules and its grants; `replace_referee_duty` (0312),
-- which copies the scope of the rows it replaces, whoever wrote them; `replace_match_referee_role`
-- (0207), until its last caller goes.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As 0207 and 0312: SECURITY INVOKER, search_path pinned, closed to PUBLIC and to the two web roles by
-- name (the image grants EXECUTE to them by name, 0184), granted to the service role, the API's.

create or replace function public.spread_pool_referees(
  p_event_id uuid,
  p_pool_id  uuid,
  p_role     text
)
returns void
language sql
volatile
security invoker
set search_path = public, pg_catalog
as $$
  insert into public.referee_assignments
    (event_id, person_id, scope_type, match_id, role, status, auto_assigned, conflicts_jsonb)
  select distinct on (m.id, r.person_id)
         r.event_id, r.person_id, 'match', m.id, r.role, r.status, false,
         coalesce(r.conflicts_jsonb, '[]'::jsonb)
    from public.referee_assignments r
    join public.matches m on m.pool_id = r.pool_id and m.status <> 'voided'
   where r.event_id = p_event_id
     and r.scope_type = 'pool'
     and r.pool_id = p_pool_id
     and r.role is not distinct from p_role
     and not exists (
       select 1 from public.referee_assignments own
        where own.event_id = p_event_id
          and own.scope_type = 'match'
          and own.match_id = m.id
          and own.role is not distinct from p_role)
   order by m.id, r.person_id, r.created_at, r.id;

  delete from public.referee_assignments r
   where r.event_id = p_event_id
     and r.scope_type = 'pool'
     and r.pool_id = p_pool_id
     and r.role is not distinct from p_role;
$$;

comment on function public.spread_pool_referees(uuid, uuid, text) is
  'Turns the holders of a role on a whole Pool into its holders bout by bout, for write_referee_role and take_off_referees (0336).';

create or replace function public.write_referee_role(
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
  v_leaving uuid[] := array_append(p_replaced_person_ids, p_person_id);
  -- A Pool-wide write is about bouts that wait, whatever it says; one that says nothing too.
  v_waiting boolean := p_pool_id is not null or coalesce(p_waiting_only, true);
  v_spread  record;
  v_pool    uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id::text, 0));

  if exists (select 1 from public.referee_assignments r
              where r.event_id = p_event_id
                and r.status = 'confirmed'
                and r.scope_type in ('pool', 'match')) then
    return 'locked';
  end if;

  if v_waiting then
    perform 1 from public.matches m
      where m.pool_id = p_pool_id or m.id = any (p_match_ids)
      order by m.id for share;
  end if;

  if p_match_ids is null
     or (cardinality(p_match_ids) = 0
         and (p_pool_id is null
              or exists (select 1 from public.matches m
                          where m.pool_id = p_pool_id and m.status <> 'voided')))
     or exists (select 1
                  from unnest(p_match_ids) as asked(id)
                  left join public.matches m
                    on m.id = asked.id
                   and (p_pool_id is null or m.pool_id = p_pool_id)
                   and (not v_waiting
                        or m.status not in ('running', 'paused', 'completed', 'voided'))
                 where m.id is null)
     or exists (select 1
                  from public.referee_assignments r
                 where r.event_id = p_event_id
                   and (r.role = p_role or r.role = any (p_other_roles))
                   and (r.match_id = any (p_match_ids)
                        or r.pool_id in (select m.pool_id from public.matches m
                                          where m.id = any (p_match_ids)))
                   and r.id <> all (p_seen_row_ids)) then
    return 'changed';
  end if;

  -- Those she replaces leave the other roles of the place, on the bouts asked: on the other bouts
  -- they keep them.
  for v_spread in
    select distinct m.pool_id, r.role
      from public.matches m
      join public.referee_assignments r on r.match_id = m.id or r.pool_id = m.pool_id
     where m.id = any (p_match_ids)
       and m.pool_id is not null
       and r.event_id = p_event_id
       and r.role = any (p_other_roles)
       and r.role <> p_role
       and r.person_id = any (p_replaced_person_ids)
  loop
    perform public.spread_pool_referees(p_event_id, v_spread.pool_id, v_spread.role);
  end loop;

  delete from public.referee_assignments r
   where r.event_id = p_event_id
     and r.role = any (p_other_roles)
     and r.role <> p_role
     and r.person_id = any (p_replaced_person_ids)
     and (r.match_id = any (p_match_ids)
          or (cardinality(p_match_ids) = 0 and r.pool_id = p_pool_id));

  if p_pool_id is not null then
    -- The whole Pool: every live bout is asked, and she replaces everybody, or nobody holds the role
    -- bout by bout.
    if not exists (select 1 from public.matches m
                    where m.pool_id = p_pool_id
                      and m.status <> 'voided'
                      and m.id <> all (p_match_ids))
       and (p_replaced_person_ids is null
            or not exists (select 1
                             from public.referee_assignments r
                             join public.matches m on m.id = r.match_id
                            where r.event_id = p_event_id
                              and r.scope_type = 'match'
                              and r.role = p_role
                              and m.pool_id = p_pool_id
                              and m.status <> 'voided')) then
      delete from public.referee_assignments r
       where r.event_id = p_event_id
         and r.role = p_role
         and (r.pool_id = p_pool_id
              or r.match_id in (select m.id from public.matches m where m.pool_id = p_pool_id))
         and (p_replaced_person_ids is null or r.person_id = any (v_leaving));

      insert into public.referee_assignments
        (event_id, person_id, scope_type, pool_id, role, status, auto_assigned, conflicts_jsonb)
      select p_event_id, p_person_id, 'pool', p_pool_id, p_role, 'assigned', false,
             coalesce(p_conflicts, '[]'::jsonb)
       where p_person_id is not null;
      return 'done';
    end if;
  end if;

  for v_pool in
    select distinct m.pool_id from public.matches m
     where m.id = any (p_match_ids) and m.pool_id is not null
  loop
    perform public.spread_pool_referees(p_event_id, v_pool, p_role);
  end loop;

  delete from public.referee_assignments r
   where r.event_id = p_event_id
     and r.scope_type = 'match'
     and r.role = p_role
     and r.match_id = any (p_match_ids)
     and (p_replaced_person_ids is null or r.person_id = any (v_leaving));

  insert into public.referee_assignments
    (event_id, person_id, scope_type, match_id, role, status, auto_assigned, conflicts_jsonb)
  select distinct p_event_id, p_person_id, 'match', asked.id, p_role, 'assigned', false,
         coalesce(p_conflicts, '[]'::jsonb)
    from unnest(p_match_ids) as asked(id)
   where p_person_id is not null;

  return 'done';
end;
$$;

comment on function public.write_referee_role(uuid, text, text[], uuid, uuid[], boolean, uuid, uuid[], uuid[], jsonb) is
  'One person takes one role on some bouts, or on a whole Pool, or the role is cleared there, in one transaction: done, locked or changed (0336).';

create or replace function public.take_off_referees(
  p_event_id uuid,
  p_row_ids  uuid[]
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_row_ids uuid[];
  v_place   record;
  v_people  uuid[];
  v_gone    integer;
  v_stayed  integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id::text, 0));

  if exists (select 1 from public.referee_assignments r
              where r.event_id = p_event_id
                and r.status = 'confirmed'
                and r.scope_type in ('pool', 'match')) then
    return jsonb_build_object('said', 'locked', 'gone', 0, 'stayed', 0);
  end if;

  -- The rows that are still there: one already gone was taken off by somebody else.
  select coalesce(array_agg(r.id), '{}') into v_row_ids
    from public.referee_assignments r
   where r.id = any (p_row_ids) and r.event_id = p_event_id;

  perform 1
     from public.matches m
    where m.id in (select r.match_id from public.referee_assignments r where r.id = any (v_row_ids))
       or m.pool_id in (select coalesce(r.pool_id, bout.pool_id)
                          from public.referee_assignments r
                          left join public.matches bout on bout.id = r.match_id
                         where r.id = any (v_row_ids))
    order by m.id
      for share;

  -- Everything asked has started: nothing is written.
  if not exists (
    select 1
      from public.referee_assignments r
      left join public.matches bout on bout.id = r.match_id
     where r.id = any (v_row_ids)
       and case when r.scope_type = 'pool'
                then exists (select 1 from public.matches m
                              where m.pool_id = r.pool_id
                                and m.status not in ('running', 'paused', 'completed', 'voided'))
                  or not exists (select 1 from public.matches m
                                  where m.pool_id = r.pool_id and m.status <> 'voided')
                else (bout.status in ('running', 'paused', 'completed')) is not true
           end) then
    return jsonb_build_object('said', 'done', 'gone', 0, 'stayed', cardinality(v_row_ids));
  end if;

  -- A Pool row must become bout rows when a bout of the Pool has started, which keeps its referee, or
  -- when a bout row goes: the Pool's holder, hidden until then, would come back on that bout.
  for v_place in
    select distinct coalesce(r.pool_id, bout.pool_id) as pool_id, r.role
      from public.referee_assignments r
      left join public.matches bout on bout.id = r.match_id
     where r.id = any (v_row_ids)
       and coalesce(r.pool_id, bout.pool_id) is not null
  loop
    select coalesce(array_agg(r.person_id), '{}') into v_people
      from public.referee_assignments r
     where r.id = any (v_row_ids)
       and r.pool_id = v_place.pool_id
       and r.role is not distinct from v_place.role;

    if exists (select 1 from public.matches m
                where m.pool_id = v_place.pool_id
                  and m.status in ('running', 'paused', 'completed'))
       or exists (select 1
                    from public.referee_assignments r
                    join public.matches bout on bout.id = r.match_id
                   where r.id = any (v_row_ids)
                     and bout.pool_id = v_place.pool_id
                     and r.role is not distinct from v_place.role) then
      perform public.spread_pool_referees(p_event_id, v_place.pool_id, v_place.role);
    end if;

    -- Whose Pool row goes, goes from every bout of the Pool.
    select v_row_ids || coalesce(array_agg(r.id), '{}') into v_row_ids
      from public.referee_assignments r
      join public.matches bout on bout.id = r.match_id
     where r.event_id = p_event_id
       and bout.pool_id = v_place.pool_id
       and r.role is not distinct from v_place.role
       and r.person_id = any (v_people);
  end loop;

  select count(*) into v_stayed
    from public.referee_assignments r
    join public.matches bout on bout.id = r.match_id
   where r.id = any (v_row_ids)
     and bout.status in ('running', 'paused', 'completed');

  delete from public.referee_assignments r
   where r.id = any (v_row_ids)
     and not exists (select 1 from public.matches bout
                      where bout.id = r.match_id
                        and bout.status in ('running', 'paused', 'completed'));
  get diagnostics v_gone = row_count;

  return jsonb_build_object('said', 'done', 'gone', v_gone, 'stayed', v_stayed);
end;
$$;

comment on function public.take_off_referees(uuid, uuid[]) is
  'Takes referee duties off by row; a bout that has started keeps its referee: {said, gone, stayed} (0336).';

revoke all on function public.spread_pool_referees(uuid, uuid, text) from public;
revoke all on function public.write_referee_role(uuid, text, text[], uuid, uuid[], boolean, uuid, uuid[], uuid[], jsonb)
  from public;
revoke all on function public.take_off_referees(uuid, uuid[]) from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.spread_pool_referees(uuid, uuid, text) from anon, authenticated;
revoke execute on function public.write_referee_role(uuid, text, text[], uuid, uuid[], boolean, uuid, uuid[], uuid[], jsonb)
  from anon, authenticated;
revoke execute on function public.take_off_referees(uuid, uuid[]) from anon, authenticated;

grant execute on function public.spread_pool_referees(uuid, uuid, text) to service_role;
grant execute on function public.write_referee_role(uuid, text, text[], uuid, uuid[], boolean, uuid, uuid[], uuid[], jsonb)
  to service_role;
grant execute on function public.take_off_referees(uuid, uuid[]) to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
declare
  wrong text;
begin
  select string_agg(f.signature, '; ') into wrong
    from (values
      ('public.spread_pool_referees(uuid, uuid, text)'),
      ('public.write_referee_role(uuid, text, text[], uuid, uuid[], boolean, uuid, uuid[], uuid[], jsonb)'),
      ('public.take_off_referees(uuid, uuid[])')) as f(signature)
   where not exists (select 1 from pg_proc p
                      where p.oid = to_regprocedure(f.signature)
                        and p.provolatile = 'v'
                        and not p.prosecdef
                        and p.proconfig = array['search_path=public, pg_catalog']
                        and not has_function_privilege('anon', p.oid, 'execute')
                        and not has_function_privilege('authenticated', p.oid, 'execute')
                        and has_function_privilege('service_role', p.oid, 'execute'));
  if wrong is not null then
    raise exception '0336: a function is missing, is not VOLATILE or SECURITY INVOKER, has no pinned search_path, or is open to a web role: %', wrong;
  end if;
end
$$;

notify pgrst, 'reload schema';
