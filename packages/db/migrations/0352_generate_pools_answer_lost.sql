-- 0352: Pools made again are recorded and told, even when the answer is lost (ruling 1088).
--
-- Marie makes the Pools again. A bout of an old Pool was fought, and Léa had asked to correct a hit of it.
-- The database saves the new Pools (`generate_pools`, 0348), and the connection drops before the API reads the
-- answer. Marie read a failure, nobody told Léa that the request went with its bout, and the bouts of an
-- entrant who is out were not forfeited. And the history never said who threw the old Pools away, even when
-- all went well: a bracket made again has its line, Pools had none.
--
-- WHAT CHANGES, in `generate_pools` alone, as `generate_bracket` does it (0351):
--   1. Two parameters: `p_phase`, the id of the new phase, which the API makes, and `p_actor`, who pressed,
--      or null.
--   2. The same call twice. The API sends the same call again when it got no answer. Under the locks of the
--      Tournament, before every other answer, the function looks for the phase `p_phase`: it stands for this
--      Tournament, so the first call landed, and the answer is `done` with its Pools read back, and nothing
--      written. A first call still running holds lock 1: the second waits, then finds its phase. A first call
--      that never landed is written now. That id in another Tournament is no `done`: the insert fails on the
--      key.
--   3. The history line, `phase.pools_regenerated`, in the redraw's own transaction, with the fields of a
--      bracket's: how many bouts went, and how many of them were no longer `scheduled`. It stands exactly when
--      the redraw does. It holds ids and numbers only, so nothing is masked. A line that cannot be written
--      stops the redraw, and nothing changes: that is wanted. A first press writes no line.
--   4. `done` no longer names the phase: the caller made its id.
-- The old signature is dropped: PostgREST would find two functions of one name. The API that calls the new
-- one lands with it.
--
-- WHAT DOES NOT CHANGE. The locks, their order and what is left of the races: the header of 0348. The other
-- answers, and the columns each row is written with. No table, no column, no data.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As 0348: SECURITY INVOKER, search_path pinned, EXECUTE revoked from PUBLIC and, by name, from anon and
-- authenticated (0184), granted to service_role. The history is one more table that the web roles cannot
-- write (0247). The DO block below proves the posture from the catalog.

drop function if exists public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb);

create or replace function public.generate_pools(
  p_tournament  uuid,
  p_replaces    uuid,
  p_discard     integer,
  p_match_rules uuid,
  p_lice        uuid,
  p_config      jsonb,
  p_pools       jsonb,
  p_phase       uuid,
  p_actor       uuid
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  team     boolean;
  gone     integer;
  played   integer;
  fought   integer;
  new_pool uuid;
  w        jsonb;
  made     jsonb := '[]'::jsonb;
begin
  -- 1 and 2. The Tournament.
  perform pg_advisory_xact_lock(hashtextextended('pool_rounds:' || p_tournament::text, 0));
  select t.entrant_kind = 'team' into team
    from public.tournaments t where t.id = p_tournament
     for share;
  if not found then
    raise exception 'Tournament % not found', p_tournament using errcode = 'P0002';
  end if;

  -- The same call sent again: the first one landed, and its answer was lost.
  if exists (select 1 from public.phases where id = p_phase and tournament_id = p_tournament) then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', p.id, 'name', p.name,
             'matchCount', (select count(*) from public.matches m where m.pool_id = p.id)
           ) order by p.sort_order), '[]'::jsonb)
      into made
      from public.pools p where p.phase_id = p_phase;
    return jsonb_build_object('answer', 'done', 'pools', made);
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
  -- The bouts that go with the old phase: all, those not `scheduled` any more, and those fought, which are
  -- the count the caller confirmed, or none.
  select count(*), count(*) filter (where status <> 'scheduled'),
         count(*) filter (where status in ('running', 'paused', 'completed'))
    into gone, played, fought
    from public.matches where phase_id = p_replaces;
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
  if p_replaces is not null then
    insert into public.audit_log (actor_user_id, action, entity_type, entity_id, payload_json)
    values (p_actor, 'phase.pools_regenerated', 'phase', p_replaces::text,
            jsonb_build_object('tournamentId', p_tournament, 'matchCount', gone,
                               'playedMatchCount', played));
  end if;

  insert into public.phases (id, tournament_id, type, sort_order, status, config_json)
  values (p_phase, p_tournament, 'pool', 1, 'pending', p_config);

  for w in
    select p.pool from jsonb_array_elements(p_pools) with ordinality as p(pool, at) order by p.at
  loop
    insert into public.pools (phase_id, name, sort_order)
    values (p_phase, w ->> 'name', (w ->> 'sortOrder')::integer)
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
    select p_phase, new_pool, p_lice, p_match_rules, b.bout ->> 'label', 'scheduled', 0, 0,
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
  return jsonb_build_object('answer', 'done', 'pools', made);
end;
$$;

comment on function public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb, uuid, uuid) is
  'Makes round 1''s Pool phase with every Pool, seat and bout, in place of the phase p_replaces, or nothing: done, stale, later_round_drawn or count_changed. The same p_phase sent again answers done and writes nothing (0352).';

revoke all on function public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb, uuid, uuid) from public;
revoke execute on function public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb, uuid, uuid)
  from anon, authenticated;
grant execute on function public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb, uuid, uuid)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb, uuid, uuid)'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0352: generate_pools is not VOLATILE SECURITY INVOKER with a pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
