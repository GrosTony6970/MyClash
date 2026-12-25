-- 0355: a bout placed by hand is pinned (ADR-020, ruling 1852).
--
-- THE NEED. The organiser drags the bronze match to piste 1 at 16:00, so the whole hall can watch.
-- The next Generate put it back where the engine wanted it: nothing on a bout said a hand had placed
-- it.
--
-- WHAT CHANGES.
--   - `matches.pinned`: true once a hand gave the bout its Lice and its time. Generate lays the other
--     bouts around it. Moving a whole day (a bar, "running late") still moves it, and keeps the mark.
--   - A trigger, the one owner of "a bout with no place is not pinned": every writer that takes a
--     Lice or a time away (Reset, a cleared day, a deleted Lice through its foreign key) unpins the
--     bout, with nothing to remember.
--   - `programme_place_bouts` (0354) leaves a pinned bout where it is, as it does a started one: for
--     a bout pinned between Generate's read and its write.
--   - `replace_pool_seat` (0328) and `write_pool_round` (0353) make a new bout in the place of another,
--     on its Lice, at its time and with its length: they give it its mark too. Nothing else changes in
--     them.
--
-- Security posture: the trigger function reads no table; search_path pinned; EXECUTE revoked from the
-- public roles by name. The column follows the table's own policies. The three functions keep their
-- posture, written again.

alter table public.matches
  add column pinned boolean not null default false;

comment on column public.matches.pinned is
  'Placed by hand: Generate leaves it on its Lice at its time (ADR-020). Never true without both.';

create or replace function public.matches_unpin_when_unplaced()
returns trigger
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  new.pinned := false;
  return new;
end;
$$;

revoke execute on function public.matches_unpin_when_unplaced() from public, anon, authenticated;

create trigger matches_unpin_when_unplaced
  before insert or update of lice_id, scheduled_at, pinned on public.matches
  for each row
  when (new.pinned and (new.lice_id is null or new.scheduled_at is null))
  execute function public.matches_unpin_when_unplaced();

create or replace function public.programme_place_bouts(p_rows jsonb)
returns integer
language sql
volatile
set search_path = public, pg_catalog
as $$
  with moved as (
    update public.matches m
      set scheduled_at = r.scheduled_at,
          lice_id = r.lice_id,
          planned_duration_override_minutes = null
      from jsonb_to_recordset(p_rows) as r(id uuid, scheduled_at timestamptz, lice_id uuid)
      where m.id = r.id
        and m.status = 'scheduled'
        and not m.pinned
      returning 1
  )
  select count(*)::integer from moved;
$$;

comment on function public.programme_place_bouts(jsonb) is
  'Generate: each bout {id, scheduled_at, lice_id} still waiting to be fought, and not pinned, takes its time and its Lice and loses its typed duration override. Updates only; answers how many bouts moved.';

revoke execute on function public.programme_place_bouts(jsonb) from public, anon, authenticated;
grant execute on function public.programme_place_bouts(jsonb) to service_role;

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
           blue_team_id, lice_id, scheduled_at, planned_duration_override_minutes, pinned
      from public.matches
     where phase_id = p_phase
       and p_out in (red_registration_id, blue_registration_id, red_team_id, blue_team_id)
     order by match_number_label, id
  loop
    insert into public.matches (
      phase_id, pool_id, match_number_label, status, match_rules_id,
      red_registration_id, blue_registration_id, red_team_id, blue_team_id, lice_id, scheduled_at,
      planned_duration_override_minutes, pinned
    )
    values (
      p_phase, old.pool_id, old.match_number_label, 'scheduled', p_match_rules,
      case when old.red_registration_id = p_out then p_in else old.red_registration_id end,
      case when old.blue_registration_id = p_out then p_in else old.blue_registration_id end,
      case when old.red_team_id = p_out then p_in else old.red_team_id end,
      case when old.blue_team_id = p_out then p_in else old.blue_team_id end,
      old.lice_id, old.scheduled_at, old.planned_duration_override_minutes, old.pinned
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
  'Gives a seat of a pool round, a Fighter''s or a team''s, to a reserve of the same kind, its bouts replaced on their piste, time and referees, under the round''s lock: done, gone, taken, round_over, started or forfeit_recorded (0316, 0318, 0328, 0355).';

revoke execute on function public.replace_pool_seat(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.replace_pool_seat(uuid, uuid, uuid, uuid) to service_role;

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
             planned_duration_override_minutes,
             pinned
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
        planned_duration_override_minutes, pinned
      )
      values (
        p_phase, the_pool, b ->> 'label', 'scheduled', p_match_rules,
        case when team then null else (b ->> 'red')::uuid end,
        case when team then null else (b ->> 'blue')::uuid end,
        case when team then (b ->> 'red')::uuid end,
        case when team then (b ->> 'blue')::uuid end,
        old.lice_id, old.scheduled_at,
        old.planned_duration_override_minutes, old.pinned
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
  'Writes a pool round that exists, under its lock: its Pools and bouts, and with p_draw its seats, names and history line, or nothing: done, already_drawn, not_over, count_changed or stale. The same p_write sent again answers done and writes nothing (0353, 0355).';

revoke execute on function public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb, uuid, uuid)
  to service_role;

NOTIFY pgrst, 'reload schema';
