-- 0353: a pool round drawn is recorded and told, even when the answer is lost (ruling 1089).
--
-- Marie draws round 2 again. A bout of the old draw was fought, and Léa had asked to correct a hit of it.
-- The database saves the new draw (`write_pool_round`, 0327), and the connection drops before the API reads
-- the answer. Marie read a failure, nobody told Léa that the request went with its bout, the history had no
-- line, the Fighters whose seat changed got no message, and the bouts of an entrant who is out were not
-- forfeited. It is the fault that 0352 cures for Generate Pools, on the third door. A first draw had it too.
--
-- WHAT CHANGES, in `write_pool_round` alone:
--   1. Two parameters: `p_write`, the id of this write, which the API makes, or null for a preparation; and
--      `p_actor`, who pressed, or null.
--   2. The same call twice. The API sends the same call again when it got no answer. 0352 looks for the new
--      phase by its id; a draw makes no phase, so it stores `p_write` with itself. Under the locks of the
--      round, before every other answer, the function reads the stored id. When it is `p_write`, the first
--      call landed: the answer is `done`, and nothing is written. A first call still running holds the
--      Tournament's round lock: the second waits, then reads the id. A first call that never landed is
--      written now. After another draw the id is another one: `already_drawn`, as before.
--      The id is `config_json.drawWrite`, BESIDE `config_json.draw` and not in it: `draw` is what was drawn
--      and how, which the history line repeats and the archive reads for ids of entrants.
--   3. The history line, `phase.pool_round_drawn`, in the draw's own transaction, with the fields that the
--      API gave it: the round, whether it was drawn before, and the draw. It stands exactly when the draw
--      does. It holds ids, numbers, yes or no and one word (how it was drawn), so nothing is masked. A line
--      that cannot be written stops the draw, and nothing changes: that is wanted. A preparation writes no
--      line and no id.
-- The old signature is dropped: PostgREST would find two functions of one name. The API that calls the new
-- one lands with it.
--
-- WHAT DOES NOT CHANGE. The rest of the body is 0327's: the locks and their order, the answers, and the
-- columns each row is written with. No table, no column, no data: a round drawn before this has no id, and
-- its next draw stores one.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As 0327: SECURITY INVOKER, search_path pinned, EXECUTE revoked from PUBLIC and, by name, from anon and
-- authenticated (0184), granted to service_role. The history is one more table that the web roles cannot
-- write (0247). No page shows the stored id. A club's own archive holds it with the whole row of the phase,
-- and the public (`anon`) can read it through PostgREST in that row, once the Tournament is published, as it
-- reads `draw` there. It is a random number that names nobody and opens nothing: only the service role runs
-- this function. The DO block below proves the posture from the catalog.

drop function if exists public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb);

create or replace function public.write_pool_round(
  p_phase uuid,
  p_seen_drawn_at timestamptz,
  p_discard integer,
  p_match_rules uuid,
  p_writes jsonb,
  p_draw jsonb,
  p_write uuid,
  p_actor uuid
)
returns text
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  ph record;
  before_phase uuid;
  fought integer;
  now_pools uuid[];
  now_bouts uuid[];
  planned_pools uuid[];
  planned_bouts uuid[];
  w jsonb;
  b jsonb;
  the_pool uuid;
  old record;
  new_bout uuid;
  the_tournament uuid;
  team boolean;
begin
  -- The Tournament's round lock first (0318), then the phase: as `renumber_prepared_rounds`, which
  -- this calls last, so a write of round 2 and one of round 3 queue, never deadlock.
  select tournament_id into the_tournament from public.phases where id = p_phase and type = 'pool';
  if found then
    perform pg_advisory_xact_lock(hashtextextended('pool_rounds:' || the_tournament::text, 0));
  end if;
  select id, tournament_id, round, drawn_at, config_json ->> 'drawWrite' as draw_write into ph
    from public.phases where id = p_phase and type = 'pool'
     for no key update;
  if not found then
    raise exception 'pool phase % not found', p_phase using errcode = 'P0002';
  end if;
  -- The same call sent again: the first one landed, and its answer was lost.
  if p_write is not null and ph.draw_write = p_write::text then
    return 'done';
  end if;
  -- 0327: a team Tournament seats teams and pits team against team (0282), as round 1 does.
  select entrant_kind = 'team' into team from public.tournaments where id = ph.tournament_id;
  -- A pad's Start being saved is waited for, then seen.
  perform 1 from public.matches where phase_id = p_phase for update;
  if ph.drawn_at is distinct from p_seen_drawn_at then
    return 'already_drawn';
  end if;
  if p_draw is not null then
    -- The round before is over: it has bouts, and each is completed or voided.
    select id into before_phase from public.phases
     where tournament_id = ph.tournament_id and type = 'pool' and round = ph.round - 1;
    if before_phase is null
       or not exists (select 1 from public.matches where phase_id = before_phase)
       or exists (
         select 1 from public.matches
          where phase_id = before_phase and status not in ('completed', 'voided')
       ) then
      return 'not_over';
    end if;
  end if;
  -- The bouts fought that the write discards: the count the caller confirmed, or none.
  select count(*)::integer into fought from public.matches
   where phase_id = p_phase and status in ('running', 'paused', 'completed');
  if fought <> coalesce(p_discard, 0) then
    return 'count_changed';
  end if;

  select coalesce(array_agg(id order by id), '{}') into now_pools
    from public.pools where phase_id = p_phase;
  select coalesce(array_agg(id order by id), '{}') into now_bouts
    from public.matches where phase_id = p_phase;
  select coalesce(array_agg(x::uuid order by x::uuid), '{}') into planned_pools
    from jsonb_array_elements_text(coalesce(p_writes -> 'plannedPools', '[]'::jsonb)) as x;
  select coalesce(array_agg(x::uuid order by x::uuid), '{}') into planned_bouts
    from jsonb_array_elements_text(coalesce(p_writes -> 'plannedBouts', '[]'::jsonb)) as x;
  if now_pools <> planned_pools or now_bouts <> planned_bouts then
    return 'stale';
  end if;
  -- 0319: every Pool and bout the writes name is one of this round's. A plan is built from the
  -- round's own Pools, so another id is a caller's bug, never a race: refused loudly, nothing written.
  if exists (
       select 1 from jsonb_array_elements(coalesce(p_writes -> 'pools', '[]'::jsonb)) as p(pool_w)
        where pool_w ->> 'poolId' is not null and not ((pool_w ->> 'poolId')::uuid = any (now_pools))
     )
     or exists (
       select 1
         from jsonb_array_elements(coalesce(p_writes -> 'pools', '[]'::jsonb)) as p(pool_w),
              jsonb_array_elements(coalesce(pool_w -> 'bouts', '[]'::jsonb)) as bt(bout_w)
        where bout_w ->> 'boutId' is not null and not ((bout_w ->> 'boutId')::uuid = any (now_bouts))
     ) then
    raise exception 'write_pool_round: a Pool or bout of the writes is not in phase %', p_phase
      using errcode = '22023';
  end if;

  -- A Pool that goes takes its seats, its bouts and their referee duties with it (0179).
  delete from public.pools
   where phase_id = p_phase
     and id in (
       select x::uuid from jsonb_array_elements_text(coalesce(p_writes -> 'removePools', '[]'::jsonb)) as x
     );
  for w in select value from jsonb_array_elements(coalesce(p_writes -> 'pools', '[]'::jsonb)) loop
    if w ->> 'poolId' is null then
      insert into public.pools (phase_id, name, sort_order, tier)
      values (p_phase, w ->> 'name', (w ->> 'sortOrder')::integer, w ->> 'tier')
      returning id into the_pool;
    else
      the_pool := (w ->> 'poolId')::uuid;
      update public.pools
         set name = w ->> 'name', sort_order = (w ->> 'sortOrder')::integer, tier = w ->> 'tier'
       where id = the_pool and phase_id = p_phase;
    end if;
    if jsonb_typeof(w -> 'members') = 'array' then
      delete from public.pool_members where pool_members.pool_id = the_pool;
      insert into public.pool_members (pool_id, registration_id, team_id, seed)
      select the_pool,
             case when team then null else seat.value::uuid end,
             case when team then seat.value::uuid end,
             seat.ordinality::integer
        from jsonb_array_elements_text(w -> 'members') with ordinality as seat(value, ordinality);
    end if;
    delete from public.matches
     where phase_id = p_phase
       and id in (
         select x::uuid from jsonb_array_elements_text(coalesce(w -> 'removeBouts', '[]'::jsonb)) as x
       );
    for b in select value from jsonb_array_elements(coalesce(w -> 'bouts', '[]'::jsonb)) loop
      if b ->> 'boutId' is null then
        insert into public.matches (
          phase_id, pool_id, match_number_label, status, match_rules_id,
          red_registration_id, blue_registration_id, red_team_id, blue_team_id
        )
        values (
          p_phase, the_pool, b ->> 'label', 'scheduled', p_match_rules,
          case when team then null else (b ->> 'red')::uuid end,
          case when team then null else (b ->> 'blue')::uuid end,
          case when team then (b ->> 'red')::uuid end,
          case when team then (b ->> 'blue')::uuid end
        );
        continue;
      end if;
      select id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, lice_id,
             scheduled_at,
             planned_duration_override_minutes
        into old
        from public.matches where id = (b ->> 'boutId')::uuid and phase_id = p_phase;
      -- 0327: a bout has names when any of its four side columns has one.
      if p_draw is null or (old.red_registration_id is null and old.blue_registration_id is null
                            and old.red_team_id is null and old.blue_team_id is null) then
        -- A bout with nobody in it: a pad refuses to start it, so it takes its names in place.
        update public.matches
           set match_number_label = b ->> 'label',
               red_registration_id = case when team then red_registration_id
                                     else coalesce((b ->> 'red')::uuid, red_registration_id) end,
               blue_registration_id = case when team then blue_registration_id
                                      else coalesce((b ->> 'blue')::uuid, blue_registration_id) end,
               red_team_id = case when team then coalesce((b ->> 'red')::uuid, red_team_id)
                             else red_team_id end,
               blue_team_id = case when team then coalesce((b ->> 'blue')::uuid, blue_team_id)
                              else blue_team_id end
         where id = old.id;
        continue;
      end if;
      -- A bout that had names never gets other names: a pad with no network may hold hits for it.
      -- A new bout takes its place, its piste, time and referee duties (the key is immediate, 0179).
      insert into public.matches (
        phase_id, pool_id, match_number_label, status, match_rules_id,
        red_registration_id, blue_registration_id, red_team_id, blue_team_id, lice_id, scheduled_at,
        planned_duration_override_minutes
      )
      values (
        p_phase, the_pool, b ->> 'label', 'scheduled', p_match_rules,
        case when team then null else (b ->> 'red')::uuid end,
        case when team then null else (b ->> 'blue')::uuid end,
        case when team then (b ->> 'red')::uuid end,
        case when team then (b ->> 'blue')::uuid end,
        old.lice_id, old.scheduled_at,
        old.planned_duration_override_minutes
      )
      returning id into new_bout;
      update public.referee_assignments set match_id = new_bout where match_id = old.id;
      delete from public.matches where id = old.id;
    end loop;
  end loop;

  if p_draw is not null then
    update public.phases
       set drawn_at = now(),
           config_json = coalesce(config_json, '{}'::jsonb)
                         || jsonb_build_object('draw', p_draw, 'drawWrite', p_write)
     where id = p_phase;
    insert into public.audit_log (actor_user_id, action, entity_type, entity_id, payload_json)
    values (p_actor, 'phase.pool_round_drawn', 'phase', p_phase::text,
            jsonb_build_object('round', ph.round, 'again', ph.drawn_at is not null) || p_draw);
  end if;
  perform public.renumber_prepared_rounds(ph.tournament_id);
  return 'done';
end;
$$;

comment on function public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb, uuid, uuid) is
  'Writes a pool round that exists, under its lock: its Pools and bouts, and with p_draw its seats, names and history line, or nothing: done, already_drawn, not_over, count_changed or stale. The same p_write sent again answers done and writes nothing (0353).';

revoke execute on function public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb, uuid, uuid)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb, uuid, uuid)'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0353: write_pool_round is not VOLATILE SECURITY INVOKER with a pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
