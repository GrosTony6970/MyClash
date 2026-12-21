-- 0339: somebody who has refereed stays on the Event's referee list (slice S8, ruling 1066).
--
-- THE STORY. Paul directed three bouts on Saturday morning, then went home. Marie takes him off the
-- referee list, to stop auto-assign from giving him more. Every duty of his went with the list row, the
-- three he had done too: he was not paid for them, and the bouts showed no referee.
--
-- WHAT CHANGES. One function; no table, no row.
--   `remove_event_referee(p_event_id, p_person_id)`: the person's duties in the Event and their row of
--   the list go together. It answers a word, and writes nothing unless it is `done`:
--     `has_refereed`: they hold a duty on a bout that has started or ended, on the bout itself, or on
--     its whole Pool when nobody else holds their role on that bout (a bout's row hides the Pool's,
--     `winningAssignmentRows`);
--     `locked`: they hold a duty, and the Event holds a confirmed one. Somebody with no duty goes
--     whatever the lock: nobody was told anything.
--   `has_refereed` comes first: an unlock would not help.
--   Their ticked Tournaments and days go with the list row (keys of 0077).
--
-- "Started" is `running`, `paused` or `completed` (`FOUGHT_STATUSES`, `matches/fought-match.ts`). A
-- voided bout is no bout.
--
-- THE RACES. It takes the transaction lock of 0312 on the Event's duties first, as 0336 and 0338 do: a
-- duty being written to this person is waited for, then goes or refuses. Then it holds the bouts of
-- their duties, so a Start being saved is waited for, and read. Named, not closed: the lock of the
-- referee board (ADR-019) does not take this lock.
--
-- WHAT DOES NOT CHANGE. The tables, their rules and their grants; the person keeps the mark of a
-- referee on their profile.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As 0207, 0312, 0336 and 0338: SECURITY INVOKER, search_path pinned, closed to PUBLIC and to the two
-- web roles by name (0184), granted to the service role, the API's.

create or replace function public.remove_event_referee(
  p_event_id  uuid,
  p_person_id uuid
)
returns text
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id::text, 0));

  perform 1
     from public.matches m
    where exists (select 1
                    from public.referee_assignments r
                   where r.event_id = p_event_id
                     and r.person_id = p_person_id
                     and (r.match_id = m.id or r.pool_id = m.pool_id))
    order by m.id
      for share;

  if exists (select 1
               from public.referee_assignments r
               join public.matches m on m.id = r.match_id or m.pool_id = r.pool_id
              where r.event_id = p_event_id
                and r.person_id = p_person_id
                and m.status in ('running', 'paused', 'completed')
                and (r.match_id is not null
                     or not exists (select 1
                                      from public.referee_assignments own
                                     where own.event_id = p_event_id
                                       and own.match_id = m.id
                                       and own.role is not distinct from r.role))) then
    return 'has_refereed';
  end if;

  if exists (select 1 from public.referee_assignments r
              where r.event_id = p_event_id
                and r.status = 'confirmed'
                and r.scope_type in ('pool', 'match'))
     and exists (select 1 from public.referee_assignments r
                  where r.event_id = p_event_id
                    and r.person_id = p_person_id) then
    return 'locked';
  end if;

  delete from public.referee_assignments r
   where r.event_id = p_event_id
     and r.person_id = p_person_id;

  delete from public.event_referees e
   where e.event_id = p_event_id
     and e.person_id = p_person_id;

  return 'done';
end;
$$;

comment on function public.remove_event_referee(uuid, uuid) is
  'Takes somebody off the Event''s referee list with their duties, in one transaction: done, locked or has_refereed (0339).';

revoke all on function public.remove_event_referee(uuid, uuid) from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.remove_event_referee(uuid, uuid) from anon, authenticated;

grant execute on function public.remove_event_referee(uuid, uuid) to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (
    select 1 from pg_proc p
     where p.oid = to_regprocedure('public.remove_event_referee(uuid, uuid)')
       and p.provolatile = 'v'
       and not p.prosecdef
       and p.proconfig = array['search_path=public, pg_catalog']
       and not has_function_privilege('anon', p.oid, 'execute')
       and not has_function_privilege('authenticated', p.oid, 'execute')
       and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0339: remove_event_referee is missing, is not VOLATILE or SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
