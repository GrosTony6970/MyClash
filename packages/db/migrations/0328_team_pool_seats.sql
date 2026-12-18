-- 0328: a reserve team takes a seat of a pool round, and a Lower team moves up (the armoury track,
-- slice 6 part 2; rulings 1427, 1430, 1435; spec
-- docs/superpowers/archive/specs/2026-12-18-team-pool-rounds-design.md).
--
-- Lyon's relay plays round 2 with levels. Team Ann sits in Upper Pool 5 against team Ben, on Piste 1
-- at 13:30. Before her first bout, Ann's captain says the team goes home: Marc takes Ann out, and
-- MyClash forfeits her bout. Marc clicks "Replace": team Cleo, the best Lower team, moves up into
-- Ann's seat, and team Eve, the best team that went home, takes Cleo's Lower seat. Without levels,
-- the next team of the ranking takes Ann's seat. Until now the three writers looked for Fighters
-- only: a team's seat was always `gone`.
--
-- WHAT CHANGES. The three functions of 0316, 0318 and 0321 keep their signatures, their answers and
-- their order. They find a seat and its bouts by the entrant's id in both kinds of column: an id is a
-- Registration's or a team's, never both (`pool_members_one_entrant`, 0282), so no kind is read.
--   1. `pool_seat_replace_refusal`: "her bouts" are those naming `p_out` on any of the four sides.
--   2. `replace_pool_seat`: the lock on her bouts (a pad's Start being saved is waited for, then
--      seen), her seat, and "the reserve already sits in the round" read both kinds. The reserve is
--      a Registration of the Tournament that is still in, or a team of the Tournament that is in
--      (`out_status is null`, 0308): a Tournament holds one kind of entrant (`entrant_kind_holds`,
--      0281), so only its own table answers, and a Registration sent for a team's seat is `taken`.
--      Each new bout and the seat swap `p_out` for `p_in` in whichever column holds it.
--   3. `move_up_pool_seat`: both seats are found in both kinds of column.
--
-- A team bout that is replaced is a new bout: the old one's line-ups (0296), order (0301) and
-- Armoury weapons and rolls (0325) go with it by cascade, for both teams, as at a draw again (0327)
-- and as a pair that changes loses its weapons (0325, item 6).
--
-- WHAT DOES NOT CHANGE. No table, no column, no data. The individual path: the same reads give the
-- same rows. Grants: SECURITY INVOKER, search_path pinned, execute for service_role only.

create or replace function public.pool_seat_replace_refusal(p_phase uuid, p_out uuid)
returns text
language sql
stable
security invoker
set search_path = public, pg_catalog
as $$
  with hers as (
    select m.id, m.status, m.started_at
      from public.matches m
     where m.phase_id = p_phase
       and p_out in (m.red_registration_id, m.blue_registration_id, m.red_team_id, m.blue_team_id)
  ),
  live as (
    select f.match_id, f.auto_created
      from public.match_forfeits f
     where f.match_id in (select id from hers)
       and f.voided_at is null
       and f.replaced_at is null
  )
  select case
    when not exists (
      select 1 from public.matches m
       where m.phase_id = p_phase
         and m.status not in ('completed', 'voided')
    ) then 'round_over'
    when exists (
      select 1 from hers
       where status in ('running', 'paused')
          or started_at is not null
          or (status = 'completed' and not exists (select 1 from live where live.match_id = hers.id))
    ) then 'started'
    when exists (select 1 from live where not live.auto_created)
      or exists (
        select 1 from public.match_penalties c
         where c.match_id in (select id from hers) and not c.voided
      ) then 'forfeit_recorded'
  end;
$$;

comment on function public.pool_seat_replace_refusal(uuid, uuid) is
  'Why a seat of a pool round may not go to a reserve: round_over, started or forfeit_recorded; null when it may. A Fighter''s or a team''s (0316, 0318, 0328).';

revoke execute on function public.pool_seat_replace_refusal(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.pool_seat_replace_refusal(uuid, uuid) to service_role;

create or replace function public.replace_pool_seat(
  p_phase uuid,
  p_out uuid,
  p_in uuid,
  p_match_rules uuid
)
returns text
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  ph record;
  seat_id uuid;
  refusal text;
  old record;
  new_bout uuid;
begin
  select id, tournament_id into ph
    from public.phases where id = p_phase and type = 'pool'
     for no key update;
  if not found then
    raise exception 'pool phase % not found', p_phase using errcode = 'P0002';
  end if;
  -- A pad's Start being saved on one of her bouts is waited for, then seen.
  perform 1 from public.matches
    where phase_id = p_phase
      and p_out in (red_registration_id, blue_registration_id, red_team_id, blue_team_id)
    for update;
  select pm.id into seat_id
    from public.pool_members pm join public.pools p on p.id = pm.pool_id
   where p.phase_id = p_phase and p_out in (pm.registration_id, pm.team_id);
  if seat_id is null then
    return 'gone';
  end if;
  -- The reserve is still in: a Registration, or a team (0328), of this Tournament.
  if not (
       exists (
         select 1 from public.registrations r
          where r.id = p_in and r.tournament_id = ph.tournament_id
            and r.status in ('registered', 'checked_in')
       )
       or exists (
         select 1 from public.teams t
          where t.id = p_in and t.tournament_id = ph.tournament_id and t.out_status is null
       )
     )
     or exists (
       select 1 from public.pool_members pm join public.pools p on p.id = pm.pool_id
        where p.phase_id = p_phase and p_in in (pm.registration_id, pm.team_id)
     ) then
    return 'taken';
  end if;
  refusal := public.pool_seat_replace_refusal(p_phase, p_out);
  if refusal is not null then
    return refusal;
  end if;

  for old in
    select id, pool_id, match_number_label, red_registration_id, blue_registration_id, red_team_id,
           blue_team_id, lice_id, scheduled_at, planned_duration_override_minutes
      from public.matches
     where phase_id = p_phase
       and p_out in (red_registration_id, blue_registration_id, red_team_id, blue_team_id)
     order by match_number_label, id
  loop
    insert into public.matches (
      phase_id, pool_id, match_number_label, status, match_rules_id,
      red_registration_id, blue_registration_id, red_team_id, blue_team_id, lice_id, scheduled_at,
      planned_duration_override_minutes
    )
    values (
      p_phase, old.pool_id, old.match_number_label, 'scheduled', p_match_rules,
      case when old.red_registration_id = p_out then p_in else old.red_registration_id end,
      case when old.blue_registration_id = p_out then p_in else old.blue_registration_id end,
      case when old.red_team_id = p_out then p_in else old.red_team_id end,
      case when old.blue_team_id = p_out then p_in else old.blue_team_id end,
      old.lice_id, old.scheduled_at, old.planned_duration_override_minutes
    )
    returning id into new_bout;
    update public.referee_assignments set match_id = new_bout where match_id = old.id;
    -- Its forfeits, cards, hits, line-ups and weapons go with it (ON DELETE CASCADE).
    delete from public.matches where id = old.id;
  end loop;

  update public.pool_members
     set registration_id = case when registration_id = p_out then p_in else registration_id end,
         team_id = case when team_id = p_out then p_in else team_id end
   where id = seat_id;
  return 'done';
end;
$$;

comment on function public.replace_pool_seat(uuid, uuid, uuid, uuid) is
  'Gives a seat of a pool round, a Fighter''s or a team''s, to a reserve of the same kind, its bouts replaced on their piste, time and referees, under the round''s lock: done, gone, taken, round_over, started or forfeit_recorded (0316, 0318, 0328).';

revoke execute on function public.replace_pool_seat(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.replace_pool_seat(uuid, uuid, uuid, uuid) to service_role;

create or replace function public.move_up_pool_seat(
  p_phase uuid,
  p_out uuid,
  p_up uuid,
  p_in uuid,
  p_match_rules uuid
)
returns text
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  the_tournament uuid;
  out_tier text;
  up_tier text;
  answer text;
begin
  select tournament_id into the_tournament from public.phases where id = p_phase and type = 'pool';
  if not found then
    raise exception 'pool phase % not found', p_phase using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pool_rounds:' || the_tournament::text, 0));

  select p.tier into out_tier
    from public.pool_members pm join public.pools p on p.id = pm.pool_id
   where p.phase_id = p_phase and p_out in (pm.registration_id, pm.team_id);
  if not found then
    return 'gone';
  end if;
  select p.tier into up_tier
    from public.pool_members pm join public.pools p on p.id = pm.pool_id
   where p.phase_id = p_phase and p_up in (pm.registration_id, pm.team_id);
  if not found then
    return 'up_gone';
  end if;
  if out_tier is distinct from 'upper' or up_tier is distinct from 'lower' then
    return 'not_tiers';
  end if;

  begin
    answer := public.replace_pool_seat(p_phase, p_up, p_in, p_match_rules);
    if answer <> 'done' then
      raise exception using errcode = 'MU001', message = 'up_' || answer;
    end if;
    answer := public.replace_pool_seat(p_phase, p_out, p_up, p_match_rules);
    if answer <> 'done' then
      raise exception using errcode = 'MU001', message = answer;
    end if;
  exception when sqlstate 'MU001' then
    return sqlerrm;
  end;
  return 'done';
end;
$$;

comment on function public.move_up_pool_seat(uuid, uuid, uuid, uuid, uuid) is
  'Gives an Upper seat of a pool round to a Lower Fighter or team, and its Lower seat to a reserve, both or neither, under the round''s lock (0321, 0328).';

revoke execute on function public.move_up_pool_seat(uuid, uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.move_up_pool_seat(uuid, uuid, uuid, uuid, uuid) to service_role;

notify pgrst, 'reload schema';
