-- 0326: Team draw, every drawn team written or none (the multi-weapon team Tournament, slice 5;
-- the spec's "Team draw").
--
-- Marc runs a team Tournament of eighteen people with no team yet. He ticks them, sorts them by
-- rating and presses "Draw teams": the API deals them in a snake into six teams of three (Task 5.1)
-- and sends the six here in one call. Either the six teams and their members are written, or, if
-- one member cannot be seated (a Person already on a team, a Person deleted meanwhile), none is: the
-- organiser never finds three teams of a draw and the rest missing.
--
-- WHAT CHANGES. One function, `draw_teams(p_tournament_id, p_teams)`. `p_teams` is a JSON array, one
-- element per team in deal order: `{ name, slug, seed, size, members: [{ person_id, position }],
-- ratings: [{ person_id, weapon, rating }] }`. It answers the new teams' ids in that order.
--
-- THE WRITE, in order, in the caller's transaction:
--   1. The Tournament row, FOR UPDATE: two draws count the cap one after the other (THE RACES).
--   2. `team_draw_not_team` unless the Tournament is a team one (a Tournament deleted meanwhile is
--      no team one either).
--   3. `team_draw_drawn` when a Pool of the Tournament holds a team, or a bracket slot of it does:
--      the test of the API's `assertNotDrawn` (`teams/composition/refresh.ts`). A team made after
--      the Pools are drawn fights in none of them.
--   4. `team_draw_full` when the teams still in (`out_status` null) plus the drawn ones are more than
--      the Tournament's cap (`max_participants`; none: no cap). The count the API's `teamsUnderCap`
--      makes (ruling 1366): an out team frees its place.
--   5. Per team, in order: the `teams` row, then `replace_team_members(id, size, members, ratings,
--      '[]')`, the roster write every save goes through (0291, 0298, 0304): the live Slot rows, the
--      frozen ratings, and all its refusals (`team_member_elsewhere`, `team_member_gone`,
--      `team_member_of_event`, ...). A refusal is left as raised: the transaction, and every team
--      written before it, rolls back. No acceptance is sent: a drawn team that breaks a team rule
--      shows its mark on the Teams list, and the organiser accepts it there (D15).
--   Every refusal is SQLSTATE 23514 with a `reason: sentence` message and a JSON `detail`, as the
--   roster write's.
--
-- THE RACES.
--   Two draws at once: the second waits on the Tournament row, then counts the first's teams under
--   the cap. Their names collide first, on `teams_tournament_name_key`: the API picks the names before
--   this call, so the second is refused 23505 and the API reads the names again and retries once.
--   A draw and "New team" at once: "New team" counts, then inserts; its insert waits on this lock
--   (the kind trigger reads the Tournament FOR SHARE, 0281) and is written after it. The cap can be
--   overrun by one: the count-then-write race "New team" already accepts (`team-cap.ts`). Named,
--   accepted.
--   A draw and "Generate Pools" at once: the Pools read the teams before the draw commits, so the
--   drawn teams are in no Pool; the next "Generate Pools" takes them. Both are the organiser's own
--   acts. Named, accepted.
--   A draw and a roster save that name the same Person: the second to insert her Slot waits on the
--   first, then is refused 23505 on `team_slots_one_team_per_person`. A save that names two Persons
--   the draw seats in two different teams can wait in a circle with it: Postgres cancels one
--   (40P01), which the API answers as a failed save. Three acts within milliseconds. Named.
--
-- WHAT DOES NOT CHANGE. No table, column, rule or grant changes. The roster write is called, not
-- changed. The score: no ruleset reads a team. No row is written by this migration.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- One function, as 0304's: SECURITY INVOKER, search_path pinned, EXECUTE revoked from PUBLIC and,
-- by name, from anon and authenticated (the image grants new functions to them by name, 0184),
-- granted to service_role. It writes `teams` and, through the roster write, `team_slots` and
-- `team_member_ratings`: no web role writes any of them (0281, 0304). The DO block below proves the
-- posture from the catalog.

create or replace function public.draw_teams(
  p_tournament_id uuid,
  p_teams         jsonb
)
returns setof uuid
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_kind  text;
  v_cap   integer;
  v_in    integer;
  v_drawn integer := jsonb_array_length(p_teams);
  v_team  jsonb;
  v_id    uuid;
begin
  select t.entrant_kind, t.max_participants
    into v_kind, v_cap
    from public.tournaments t
   where t.id = p_tournament_id
     for update;
  if v_kind is distinct from 'team' then
    raise exception using errcode = '23514',
      message = 'team_draw_not_team: the Tournament is not a team Tournament',
      detail = jsonb_build_object('tournamentId', p_tournament_id)::text;
  end if;

  if exists (select 1
               from public.pool_members pm
               join public.pools p on p.id = pm.pool_id
               join public.phases ph on ph.id = p.phase_id
              where ph.tournament_id = p_tournament_id
                and pm.team_id is not null)
     or exists (select 1
                  from public.bracket_slots bs
                  join public.phases ph on ph.id = bs.phase_id
                 where ph.tournament_id = p_tournament_id
                   and (bs.team_a_id is not null or bs.team_b_id is not null)) then
    raise exception using errcode = '23514',
      message = 'team_draw_drawn: the Pools or the bracket of the Tournament are drawn',
      detail = jsonb_build_object('tournamentId', p_tournament_id)::text;
  end if;

  if v_cap is not null then
    select count(*)::integer into v_in
      from public.teams tm
     where tm.tournament_id = p_tournament_id
       and tm.out_status is null;
    if v_in + v_drawn > v_cap then
      raise exception using errcode = '23514',
        message = 'team_draw_full: the drawn teams do not fit under the cap',
        detail = jsonb_build_object('inCount', v_in, 'drawn', v_drawn, 'cap', v_cap)::text;
    end if;
  end if;

  for i in 0 .. v_drawn - 1 loop
    v_team := p_teams -> i;
    insert into public.teams (tournament_id, name, slug, size, seed)
    values (p_tournament_id, v_team ->> 'name', v_team ->> 'slug', (v_team ->> 'size')::integer,
            (v_team ->> 'seed')::integer)
    returning id into v_id;
    perform public.replace_team_members(v_id, (v_team ->> 'size')::integer,
                                        coalesce(v_team -> 'members', '[]'::jsonb),
                                        coalesce(v_team -> 'ratings', '[]'::jsonb),
                                        '[]'::jsonb);
    return next v_id;
  end loop;
end;
$$;

comment on function public.draw_teams(uuid, jsonb) is
  'Team draw: writes every drawn team of a team Tournament with its members and frozen ratings, through the roster write, or none; refuses a drawn Tournament and a draw over the cap (0326).';

revoke all on function public.draw_teams(uuid, jsonb) from public;
revoke execute on function public.draw_teams(uuid, jsonb) from anon, authenticated;
grant execute on function public.draw_teams(uuid, jsonb) to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.draw_teams(uuid, jsonb)'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0326: draw_teams is not VOLATILE SECURITY INVOKER with a pinned search_path, or is open to a web role';
  end if;
  if (select count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = 'draw_teams') <> 1 then
    raise exception '0326: draw_teams has more than one signature';
  end if;
end
$$;

notify pgrst, 'reload schema';
