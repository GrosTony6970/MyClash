-- 0318: a seat of a pool round that is over no longer goes to a reserve, and the writers of a pool
-- round take one lock per Tournament first (S2 part 2, the closing review of 2026-12-15; 0315, 0316).
-- Part 2 is below.
--
-- Ann withdraws during round 2, the last round. Her bouts are forfeited by MyClash itself
-- (`auto_created`), which 0316 rightly reads as no refusal: the reserve takes the seat and fights
-- them. But nothing ended that window. Round 2 ended, the bracket was filled from it, and a click on
-- "Replace" still gave Cleo five new bouts: the opponents' forfeit wins went, round 2 was open again
-- under a filled bracket, a Pools-only Tournament went back to "not decided" and a League recompute
-- would drop its points. With round 3 drawn, round 2 not being over hid that round 3 no longer
-- agreed with it.
--
-- WHAT CHANGES. `pool_seat_replace_refusal` answers `round_over` first, when every bout of the round
-- is completed or voided. A later round is drawn, and a bracket filled, only once that is so: one
-- answer closes all three. `replace_pool_seat` returns it as its other refusals (it reads this
-- function under the round's lock and the locks of her bouts); the API answers 409 `seat_round_over`.
--
-- THE RACE, named: the round's last other bout is saved between the read and the replace. A result
-- takes no lock of the phase, so the replace can still pass on a round that ends a moment later: the
-- reserve's new bouts then open it again, and the Pools page shows its bouts left, as for any bout
-- put back in play. Closing that would put the round's lock on every result save (hard rule 3).
--
-- WHAT DOES NOT CHANGE. The other answers, their order, and every grant: SECURITY INVOKER,
-- search_path pinned, execute for service_role only.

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
       and p_out in (m.red_registration_id, m.blue_registration_id)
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
  'Why a seat of a pool round may not go to a reserve: round_over, started or forfeit_recorded; null when it may (0316, 0318).';

revoke execute on function public.pool_seat_replace_refusal(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.pool_seat_replace_refusal(uuid, uuid) to service_role;

comment on function public.replace_pool_seat(uuid, uuid, uuid, uuid) is
  'Gives a Fighter''s seat of a pool round to a reserve, her bouts replaced on their piste, time and referees, under the round''s lock: done, gone, taken, round_over, started or forfeit_recorded (0316, 0318).';

-- ── 0318, part 2: one round lock per Tournament ─────────────────────────────────────────────────
--
-- `write_pool_round` locked its own phase, then its last statement, `renumber_prepared_rounds`, locked
-- every prepared round in no fixed order. A write of round 2 and one of round 3 at once (or Generate
-- Pools' renumbering beside a write of round 3) could each hold one phase and wait for the other: a
-- deadlock, which Postgres ends by failing one (a 500 to the organiser). Both now take one advisory
-- lock per Tournament first, held to the end of the transaction, so they queue. The lock is
-- re-entrant: the renumbering inside a write takes it again at no cost. Their bodies are 0315's
-- otherwise, and so are their grants.

create or replace function public.renumber_prepared_rounds(p_tournament uuid)
returns integer
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  ph record;
  pl record;
  before_n integer := 0;
  i integer;
  moved integer := 0;
begin
  -- Every writer of a pool round takes this first (0318): two never wait on each other's phases.
  perform pg_advisory_xact_lock(hashtextextended('pool_rounds:' || p_tournament::text, 0));
  perform 1 from public.phases
   where tournament_id = p_tournament and type = 'pool' and round > 1 and drawn_at is null
   for no key update;
  for ph in
    select id, round, drawn_at from public.phases
     where tournament_id = p_tournament and type = 'pool'
     order by round
  loop
    if ph.round > 1 and ph.drawn_at is null then
      i := 0;
      for pl in
        select id, name, sort_order from public.pools where phase_id = ph.id order by sort_order, id
      loop
        if pl.sort_order <> before_n + i then
          moved := moved + 1;
        end if;
        update public.pools
           set sort_order = before_n + i,
               name = case when pl.name ~ '^Pool [0-9]+$' then 'Pool ' || (before_n + i + 1) else pl.name end
         where id = pl.id
           and (sort_order <> before_n + i
                or (pl.name ~ '^Pool [0-9]+$' and pl.name <> 'Pool ' || (before_n + i + 1)));
        update public.matches
           set match_number_label =
                 regexp_replace(match_number_label, '-P[^-]+-', '-P' || (before_n + i + 1) || '-')
         where pool_id = pl.id
           and match_number_label is distinct from
                 regexp_replace(match_number_label, '-P[^-]+-', '-P' || (before_n + i + 1) || '-');
        i := i + 1;
      end loop;
    end if;
    -- After the highest number of this round: a drawn round keeps its own, gaps included.
    before_n := greatest(
      before_n,
      coalesce((select max(sort_order) + 1 from public.pools where phase_id = ph.id), before_n)
    );
  end loop;
  return moved;
end;
$$;

create or replace function public.write_pool_round(
  p_phase uuid,
  p_seen_drawn_at timestamptz,
  p_discard integer,
  p_match_rules uuid,
  p_writes jsonb,
  p_draw jsonb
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
begin
  -- The Tournament's round lock first (0318), then the phase: as `renumber_prepared_rounds`, which
  -- this calls last, so a write of round 2 and one of round 3 queue, never deadlock.
  select tournament_id into the_tournament from public.phases where id = p_phase and type = 'pool';
  if found then
    perform pg_advisory_xact_lock(hashtextextended('pool_rounds:' || the_tournament::text, 0));
  end if;
  select id, tournament_id, round, drawn_at into ph
    from public.phases where id = p_phase and type = 'pool'
     for no key update;
  if not found then
    raise exception 'pool phase % not found', p_phase using errcode = 'P0002';
  end if;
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

  -- A Pool that goes takes its seats, its bouts and their referee duties with it (0179).
  delete from public.pools
   where phase_id = p_phase
     and id in (
       select x::uuid from jsonb_array_elements_text(coalesce(p_writes -> 'removePools', '[]'::jsonb)) as x
     );
  for w in select value from jsonb_array_elements(coalesce(p_writes -> 'pools', '[]'::jsonb)) loop
    if w ->> 'poolId' is null then
      insert into public.pools (phase_id, name, sort_order)
      values (p_phase, w ->> 'name', (w ->> 'sortOrder')::integer)
      returning id into the_pool;
    else
      the_pool := (w ->> 'poolId')::uuid;
      update public.pools
         set name = w ->> 'name', sort_order = (w ->> 'sortOrder')::integer
       where id = the_pool and phase_id = p_phase;
    end if;
    if jsonb_typeof(w -> 'members') = 'array' then
      delete from public.pool_members where pool_members.pool_id = the_pool;
      insert into public.pool_members (pool_id, registration_id, seed)
      select the_pool, seat.value::uuid, seat.ordinality::integer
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
          red_registration_id, blue_registration_id
        )
        values (
          p_phase, the_pool, b ->> 'label', 'scheduled', p_match_rules,
          (b ->> 'red')::uuid, (b ->> 'blue')::uuid
        );
        continue;
      end if;
      select id, red_registration_id, blue_registration_id, lice_id, scheduled_at,
             planned_duration_override_minutes
        into old
        from public.matches where id = (b ->> 'boutId')::uuid and phase_id = p_phase;
      if p_draw is null or (old.red_registration_id is null and old.blue_registration_id is null) then
        -- A bout with nobody in it: a pad refuses to start it, so it takes its names in place.
        update public.matches
           set match_number_label = b ->> 'label',
               red_registration_id = coalesce((b ->> 'red')::uuid, red_registration_id),
               blue_registration_id = coalesce((b ->> 'blue')::uuid, blue_registration_id)
         where id = old.id;
        continue;
      end if;
      -- A bout that had names never gets other names: a pad with no network may hold hits for it.
      -- A new bout takes its place, its piste, time and referee duties (the key is immediate, 0179).
      insert into public.matches (
        phase_id, pool_id, match_number_label, status, match_rules_id,
        red_registration_id, blue_registration_id, lice_id, scheduled_at,
        planned_duration_override_minutes
      )
      values (
        p_phase, the_pool, b ->> 'label', 'scheduled', p_match_rules,
        (b ->> 'red')::uuid, (b ->> 'blue')::uuid, old.lice_id, old.scheduled_at,
        old.planned_duration_override_minutes
      )
      returning id into new_bout;
      update public.referee_assignments set match_id = new_bout where match_id = old.id;
      delete from public.matches where id = old.id;
    end loop;
  end loop;

  if p_draw is not null then
    update public.phases
       set drawn_at = now(), config_json = coalesce(config_json, '{}'::jsonb) || jsonb_build_object('draw', p_draw)
     where id = p_phase;
  end if;
  perform public.renumber_prepared_rounds(ph.tournament_id);
  return 'done';
end;
$$;

revoke execute on function public.renumber_prepared_rounds(uuid) from public, anon, authenticated;
grant execute on function public.renumber_prepared_rounds(uuid) to service_role;
revoke execute on function public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb)
  to service_role;

notify pgrst, 'reload schema';
