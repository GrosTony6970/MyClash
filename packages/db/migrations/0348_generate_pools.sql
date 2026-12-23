-- 0348: Generate Pools writes all the Pools of round 1 or none (ruling 1083).
--
-- Marie presses "Generate Pools" for 40 people in 8 Pools. The API wrote the phase, then Pool by Pool the
-- Pool, its seats and its bouts, each in a call of its own. At Pool 4 a call failed: three Pools stood, 25
-- people had no Pool, and her next press was refused, "A pool phase already exists". On a forced redraw it
-- was worse: the old Pools were deleted first, in another call.
--
-- WHAT CHANGES. One function, `generate_pools(p_tournament, p_replaces, p_discard, p_match_rules, p_lice,
-- p_config, p_pools)`: the delete of the phase it replaces (`p_replaces`, null on a first press), the new
-- phase, its Pools, their seats and bouts, and the numbers of the prepared rounds after it, in one
-- transaction. The API's Generate Pools is its one caller. `p_pools` is `[{ name, sortOrder, members: [entrant id], bouts: [{
-- label, red, blue }] }]`: who sits where and who meets whom is the API's (`@myclash/rules`). An entrant id
-- is a team's in a team Tournament, else a Registration's.
--
-- THE ANSWERS, each given before any change:
--   { answer: 'stale' }              `p_replaces` is no longer this Tournament's Pool phase of round 1;
--   { answer: 'later_round_drawn' }  a later pool round is drawn: its bouts name the Pools after round 1's;
--   { answer: 'count_changed', fought }  the bouts running, paused or completed are not `p_discard`;
--   { answer: 'done', phaseId, pools: [{ id, name, matchCount }] }, the Pools in the order sent.
-- A phase of round 1 that stands and was not named is the unique index's (23505,
-- `phases_one_pool_phase_per_round`, 0313). A format or a kind that takes no Pools is the phase trigger's
-- (0322). Either one writes nothing.
--
-- THE RACES. The locks, in this order and no other:
--   1. The Tournament's pool-round lock (0318), the key of `write_pool_round` and
--      `renumber_prepared_rounds`. Two presses queue: the second meets the first's phase. A draw of round 2
--      queues: it is committed and seen here (`later_round_drawn`), or it reads the new round 1.
--   2. The Tournament's row FOR SHARE. `save_teams` (0346) takes it FOR UPDATE and `stamp_match_rules`
--      (0232) FOR NO KEY UPDATE, each before the teams or the bouts it locks: they queue. The phase
--      trigger (0322) wants the same lock at the insert. Taken there first, after the old bouts, it would
--      deadlock with a save of the rules.
--   3. The replaced phase FOR UPDATE. `replace_pool_seat` (0328) takes the phase, then its bouts, with no
--      lock 1. A bout or a Pool being added holds the phase too, so none can arrive after lock 4.
--   4. Its bouts FOR UPDATE, in id order. An Armoury call (0325) and the referee writes (0336, 0338, 0339)
--      lock bouts in id order. A pad's Start being saved is waited for, then counted.
--   5. The teams to seat FOR KEY SHARE, in id order, before the seats. A Person's force delete locks her
--      teams in id order (0304). The orders of a team bout (0301) lock the bout, then its teams.
-- What can still wait on this in a circle, and Postgres then ends one of the two (40P01, nothing of it
-- written): the delete of one old Pool, of an entrant, or of the piste the new bouts go on, which locks
-- its own row before its bouts; one statement that moves several bouts in another order than by id, such
-- as the piste of a whole Pool; and a referee swap (0341), which locks the duty before its bout. The API
-- says "press again".
-- A round 2 being prepared at the same moment (`prepare_pool_round`, 0320, takes no lock 1) can keep the
-- numbers after the old round 1, as before: the next write of a round numbers it again.
--
-- WHAT DOES NOT CHANGE. No table, no column, no data, and the columns each row is written with.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- SECURITY INVOKER, search_path pinned, EXECUTE revoked from PUBLIC and, by name, from anon and
-- authenticated (0184), granted to service_role. It writes only tables the web roles cannot write (0247).
-- The DO block below proves the posture from the catalog.

create or replace function public.generate_pools(
  p_tournament  uuid,
  p_replaces    uuid,
  p_discard     integer,
  p_match_rules uuid,
  p_lice        uuid,
  p_config      jsonb,
  p_pools       jsonb
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  team      boolean;
  fought    integer;
  new_phase uuid;
  new_pool  uuid;
  w         jsonb;
  made      jsonb := '[]'::jsonb;
begin
  -- 1 and 2. The Tournament.
  perform pg_advisory_xact_lock(hashtextextended('pool_rounds:' || p_tournament::text, 0));
  select t.entrant_kind = 'team' into team
    from public.tournaments t where t.id = p_tournament
     for share;
  if not found then
    raise exception 'Tournament % not found', p_tournament using errcode = 'P0002';
  end if;

  -- 3 and 4. The phase it replaces, and its bouts.
  if p_replaces is not null then
    perform 1 from public.phases
      where id = p_replaces and tournament_id = p_tournament and type = 'pool' and round = 1
      for update;
    if not found then
      return jsonb_build_object('answer', 'stale');
    end if;
    perform 1 from public.matches where phase_id = p_replaces order by id for update;
  end if;

  if exists (select 1 from public.phases
              where tournament_id = p_tournament and type = 'pool' and round > 1
                and drawn_at is not null) then
    return jsonb_build_object('answer', 'later_round_drawn');
  end if;
  -- The bouts fought that go with the old phase: the count the caller confirmed, or none.
  select count(*)::integer into fought from public.matches
   where phase_id = p_replaces and status in ('running', 'paused', 'completed');
  if fought <> coalesce(p_discard, 0) then
    return jsonb_build_object('answer', 'count_changed', 'fought', fought);
  end if;

  -- 5. The teams.
  if team then
    perform 1 from public.teams
      where id in (select seat.value::uuid
                     from jsonb_array_elements(p_pools) as p(pool),
                          jsonb_array_elements_text(p.pool -> 'members') as seat(value))
      order by id
      for key share;
  end if;

  -- The old Pools go with their seats, bouts, hits, cards and referee duties (ON DELETE CASCADE).
  delete from public.phases where id = p_replaces;

  insert into public.phases (tournament_id, type, sort_order, status, config_json)
  values (p_tournament, 'pool', 1, 'pending', p_config)
  returning id into new_phase;

  for w in
    select p.pool from jsonb_array_elements(p_pools) with ordinality as p(pool, at) order by p.at
  loop
    insert into public.pools (phase_id, name, sort_order)
    values (new_phase, w ->> 'name', (w ->> 'sortOrder')::integer)
    returning id into new_pool;

    insert into public.pool_members (pool_id, registration_id, team_id, seed)
    select new_pool,
           case when team then null else seat.value::uuid end,
           case when team then seat.value::uuid end,
           seat.at::integer
      from jsonb_array_elements_text(w -> 'members') with ordinality as seat(value, at);

    insert into public.matches (
      phase_id, pool_id, lice_id, match_rules_id, match_number_label, status, red_score, blue_score,
      red_registration_id, blue_registration_id, red_team_id, blue_team_id
    )
    select new_phase, new_pool, p_lice, p_match_rules, b.bout ->> 'label', 'scheduled', 0, 0,
           case when team then null else (b.bout ->> 'red')::uuid end,
           case when team then null else (b.bout ->> 'blue')::uuid end,
           case when team then (b.bout ->> 'red')::uuid end,
           case when team then (b.bout ->> 'blue')::uuid end
      from jsonb_array_elements(w -> 'bouts') with ordinality as b(bout, at)
     order by b.at;

    made := made || jsonb_build_object(
      'id', new_pool, 'name', w ->> 'name', 'matchCount', jsonb_array_length(w -> 'bouts'));
  end loop;

  -- A prepared round 2 follows the new round 1's numbers, as at the end of `write_pool_round`.
  perform public.renumber_prepared_rounds(p_tournament);
  return jsonb_build_object('answer', 'done', 'phaseId', new_phase, 'pools', made);
end;
$$;

comment on function public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb) is
  'Makes round 1''s Pool phase with every Pool, seat and bout, in place of the phase p_replaces, or nothing: done, stale, later_round_drawn or count_changed (0348).';

revoke all on function public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb) from public;
revoke execute on function public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb)
  from anon, authenticated;
grant execute on function public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb)'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0348: generate_pools is not VOLATILE SECURITY INVOKER with a pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
