-- 0344: several teams of a Tournament saved in one call, all or none (slice S9 of the MCP server's Event
-- setup; ruling 1080.2, the plan's Task 5a).
--
-- "Move Paul to Paris B and Tom to Lyon A." The roster write (0291, 0342) saves one team, and refuses a
-- Person who is on another one. So Paul cannot join Paris before he leaves Lyon, and Tom cannot join Lyon
-- before he leaves Paris: no order of two saves writes this. And a new team was two writes, the team and
-- then its members: the second refused left an empty team that held a name and a place.
--
-- WHAT CHANGES. One function, `save_teams(p_tournament_id, p_teams)`. It answers one team id per element
-- of the list, in the order of the list. Nothing calls it yet. Each element:
--   { id, name, slug, color, seed, size, members, ratings, expected, accepts }
--   `id` absent: a new team, which needs `name`, `slug` and `size`. Otherwise only what changes is sent, and
--   the PRESENCE of a key decides, as null clears a colour or a seed. `members` comes with `size`; they,
--   `ratings` and `accepts` are the roster write's own (0304). `expected` is the roster the caller read
--   (0342): a team that exists and sends `members` or `accepts` sends it, and is refused without it.
--
-- THE STEPS, in one transaction:
--   1. The Tournament's row is locked, and refused when it is not a team Tournament.
--   2. The teams that exist are locked in id order; one that is not of this Tournament is refused.
--   3. Each `expected` is compared before anything is written. Exactly: "already equal to the one sent"
--      (0342) is not asked, as `accepts` alone sends no roster.
--   4. The cap, only when the list makes a team: a Tournament over its cap still takes a swap.
--   5. The names, colours and seeds, before any insert: a new team may take a name just left. A renamed
--      team takes its id as its name first, so two teams can swap their names.
--   6. A team that loses somebody is saved with those who stay, on their new Slots and at the new size:
--      after this step nobody who moves is on a team.
--   7. The new teams are inserted.
--   8. Each roster is saved whole, with its ratings and acceptances. `accepts` alone writes those rows only.
--   Steps 6 and 8 go through `replace_team_members`: no roster rule is written here. An element with no
--   `members` touches no Slot.
--
-- WHAT IS REFUSED here, SQLSTATE 23514, the reason first in the message as 0291's: `teams_not_team`,
-- `team_not_found`, `team_changed`, `teams_full`. The roster write's refusals come through as they are. A
-- name taken by a team that is not in the list is the unique index's (23505).
--
-- THE RACES.
--   Two calls on one Tournament: the lock of step 1 orders them, so the second compares, and counts the
--   cap, on what the first committed. Two that swap the same people: the second is refused `team_changed`.
--   A call and one team's save from the tab: the lock on that team orders them, and the later one is
--   refused. A Person's force delete locks her teams in id order too (0304).
--   Two saves that put one Person in two teams, one of them from the tab: the unique index lets one
--   through; when each waits on the other, Postgres ends one (40P01), and nothing of it is written.
--   A Pools write locks the teams it seats in seat order, by its keys, and step 2 locks them by id: when
--   each waits on the other, Postgres ends one (40P01), this call or the Pools write.
--   "New team" on the tab counts the cap with no lock: one team over, as before.
--
-- WHAT DOES NOT CHANGE. The roster write, the draw (0326), every table and rule. A drawn Tournament is not
-- refused: a team can be added after the draw, as on the tab. The score: no ruleset reads a team.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As the roster write: SECURITY INVOKER, search_path pinned, EXECUTE revoked from PUBLIC and, by name, from
-- anon and authenticated (0184), granted to service_role. The DO block below proves it from the catalog.

create or replace function public.save_teams(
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
  v_new   integer;
  v_teams jsonb;
  v_team  jsonb;
  v_id    uuid;
begin
  -- 1. The Tournament.
  select t.entrant_kind, t.max_participants
    into v_kind, v_cap
    from public.tournaments t
   where t.id = p_tournament_id
     for update;
  if v_kind is distinct from 'team' then
    raise exception using errcode = '23514',
      message = 'teams_not_team: the Tournament is not a team Tournament',
      detail = jsonb_build_object('tournamentId', p_tournament_id)::text;
  end if;

  -- The list with an id for each new team, marked as new.
  select coalesce(jsonb_agg(e.team || jsonb_build_object(
                              'id', coalesce((e.team ->> 'id')::uuid, gen_random_uuid()),
                              'isNew', e.team ->> 'id' is null)
                            order by e.at), '[]'::jsonb),
         count(*) filter (where e.team ->> 'id' is null)
    into v_teams, v_new
    from jsonb_array_elements(p_teams) with ordinality as e(team, at);

  -- 2. The teams that exist.
  perform 1
     from public.teams tm
    where tm.tournament_id = p_tournament_id
      and tm.id in (select (e.team ->> 'id')::uuid from jsonb_array_elements(v_teams) as e(team))
    order by tm.id
      for update;
  select (e.team ->> 'id')::uuid into v_id
    from jsonb_array_elements(v_teams) as e(team)
   where not (e.team ->> 'isNew')::boolean
     and not exists (select 1 from public.teams tm
                      where tm.id = (e.team ->> 'id')::uuid
                        and tm.tournament_id = p_tournament_id)
   limit 1;
  if found then
    raise exception using errcode = '23514',
      message = 'team_not_found: a team is not one of the Tournament',
      detail = jsonb_build_object('teamId', v_id)::text;
  end if;

  -- 3. The rosters read. No `expected` is no roster, so it is refused too (0342, `team_roster_is`).
  select (e.team ->> 'id')::uuid into v_id
    from jsonb_array_elements(v_teams) as e(team)
   where not (e.team ->> 'isNew')::boolean
     and e.team ?| array['members', 'accepts', 'expected']
     and not public.team_roster_is((e.team ->> 'id')::uuid,
                                   (e.team -> 'expected' ->> 'size')::integer,
                                   e.team -> 'expected' -> 'members')
   limit 1;
  if found then
    raise exception using errcode = '23514',
      message = 'team_changed: the roster is not the one the caller read',
      detail = jsonb_build_object('teamId', v_id)::text;
  end if;

  -- 4. The cap.
  if v_new > 0 and v_cap is not null then
    select count(*)::integer into v_in
      from public.teams tm
     where tm.tournament_id = p_tournament_id
       and tm.out_status is null;
    if v_in + v_new > v_cap then
      raise exception using errcode = '23514',
        message = 'teams_full: the new teams do not fit under the cap',
        detail = jsonb_build_object('inCount', v_in, 'new', v_new, 'cap', v_cap)::text;
    end if;
  end if;

  -- 5. The names, colours and seeds. The name index is checked row by row: every renamed team leaves its
  -- name before one takes it.
  update public.teams tm
     set name = tm.id::text
    from jsonb_array_elements(v_teams) as e(team)
   where tm.id = (e.team ->> 'id')::uuid
     and e.team ? 'name';
  update public.teams tm
     set name = case when e.team ? 'name' then e.team ->> 'name' else tm.name end,
         color = case when e.team ? 'color' then e.team ->> 'color' else tm.color end,
         seed = case when e.team ? 'seed' then (e.team ->> 'seed')::integer else tm.seed end,
         updated_at = now()
    from jsonb_array_elements(v_teams) as e(team)
   where tm.id = (e.team ->> 'id')::uuid
     and e.team ?| array['name', 'color', 'seed'];

  -- 6. Whoever leaves a team leaves it before anybody arrives.
  for v_team in
    select e.team
      from jsonb_array_elements(v_teams) with ordinality as e(team, at)
     where e.team ? 'members'
       and exists (select 1
                     from public.team_slots s
                    where s.team_id = (e.team ->> 'id')::uuid
                      and s.retired_at is null
                      and s.person_id not in (select m.person_id
                                                from jsonb_to_recordset(e.team -> 'members')
                                                     as m(person_id uuid)))
     order by e.at
  loop
    perform public.replace_team_members(
      (v_team ->> 'id')::uuid,
      (v_team ->> 'size')::integer,
      (select coalesce(jsonb_agg(m.member), '[]'::jsonb)
         from jsonb_array_elements(v_team -> 'members') as m(member)
        where exists (select 1
                        from public.team_slots s
                       where s.team_id = (v_team ->> 'id')::uuid
                         and s.retired_at is null
                         and s.person_id = (m.member ->> 'person_id')::uuid)));
  end loop;

  -- 7. The new teams.
  insert into public.teams (id, tournament_id, name, slug, size, color, seed)
  select (e.team ->> 'id')::uuid, p_tournament_id, e.team ->> 'name', e.team ->> 'slug',
         (e.team ->> 'size')::integer, e.team ->> 'color', (e.team ->> 'seed')::integer
    from jsonb_array_elements(v_teams) as e(team)
   where (e.team ->> 'isNew')::boolean;

  -- 8. The rosters whole; or the acceptances alone, as 0304's THE WRITE c.
  for v_team in
    select e.team from jsonb_array_elements(v_teams) with ordinality as e(team, at) order by e.at
  loop
    v_id := (v_team ->> 'id')::uuid;
    if v_team ? 'members' then
      perform public.replace_team_members(v_id, (v_team ->> 'size')::integer, v_team -> 'members',
                                          coalesce(v_team -> 'ratings', '[]'::jsonb),
                                          coalesce(v_team -> 'accepts', '[]'::jsonb));
    elsif v_team ? 'accepts' then
      insert into public.team_rule_exceptions
             (team_id, kind, status, roster_key, rule_key, accepted_by_user_id)
      select v_id, a.kind, a.status, a.roster_key, a.rule_key, a.accepted_by_user_id
        from jsonb_to_recordset(v_team -> 'accepts')
             as a(kind text, status text, roster_key text, rule_key text, accepted_by_user_id uuid)
      on conflict (team_id, kind) do update
         set status = excluded.status,
             roster_key = excluded.roster_key,
             rule_key = excluded.rule_key,
             accepted_by_user_id = excluded.accepted_by_user_id,
             accepted_at = now();
    end if;
    return next v_id;
  end loop;
end;
$$;

comment on function public.save_teams(uuid, jsonb) is
  'Saves several teams of a team Tournament in one call, new and existing, or none: names, colours, seeds, rosters through the roster write, acceptances. Refuses a roster that is not the one read, and new teams over the cap. Answers one id per element, in order (0344).';

revoke all on function public.save_teams(uuid, jsonb) from public;
revoke execute on function public.save_teams(uuid, jsonb) from anon, authenticated;
grant execute on function public.save_teams(uuid, jsonb) to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.save_teams(uuid, jsonb)'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0344: save_teams is not VOLATILE SECURITY INVOKER with a pinned search_path, or is open to a web role';
  end if;
  if (select count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = 'save_teams') <> 1 then
    raise exception '0344: save_teams has more than one signature';
  end if;
end
$$;

notify pgrst, 'reload schema';
