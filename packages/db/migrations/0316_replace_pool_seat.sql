-- 0316: a reserve takes the seat of a Fighter who left a pool round (the Tournament wizard, S2 part
-- 2, "two or three pool rounds"; spec `docs/superpowers/specs/2026-12-13-pool-rounds-design.md`, "A
-- reserve"; plan calls 8 and 11).
--
-- Round 2 is drawn. Ann sits in Pool 5 with five bouts, on Piste 1 from 13:30, with their referees.
-- At 13:00 she withdraws: MyClash forfeits her five bouts. Marie clicks "Replace": Cleo, the next
-- Fighter of the ranking who did not go on, takes Ann's seat. Cleo has five bouts to fight, on the
-- same piste, at the same times, with the same referees.
--
-- WHAT CHANGES.
--   1. `pool_seat_replace_refusal(phase, out)`: why a seat of a pool round may not be given to a
--      reserve now, or null. `started`: a bout of hers is running or paused, has a `started_at`, or
--      is completed with no live forfeit record (it was fought). `forfeit_recorded`: one of her
--      bouts holds a live forfeit recorded by hand, or a card not voided (hers or her opponent's:
--      a card can be given before the Start, ruling 286a). It may be why she is out, and it would go
--      with the bout: Marie takes it back first (call 11). A forfeit MyClash made by itself
--      (`auto_created`) is no refusal: it is an effect of her status, not its cause. The Pools page
--      reads it to say why "Replace" waits; the writer below reads the same, under its locks.
--   2. `replace_pool_seat(phase, out, in, match rules)`: the one writer. The phase FOR NO KEY UPDATE
--      first, then her bouts FOR UPDATE, so a pad's Start being saved is waited for and then seen
--      (as `write_pool_round`, 0315). It answers, in this order: `gone` when she has no seat in the
--      round (a second Replace of the same seat); `taken` when the reserve is no Registration of
--      the Tournament that is still in (registered or checked in), or already sits in the round;
--      the refusal of 1; else `done`. Each bout of hers is REPLACED by a new one with the reserve's
--      name on her side, in the same Pool, with its label, piste, time, planned length and referee
--      duties (call 8: a pad with no network may hold hits for the old bout, which go with it). The
--      forfeits MyClash made for her go with the old bouts. Then the seat is the reserve's. A new
--      bout takes `match rules` (NOT NULL since 0232). The notes of 0311 bring the referee check and
--      the reminders, as at the draw.
--
-- An opponent who is out forfeits the new bout by the API's follow after the write, so the reserve
-- has the win; if the opponent comes back, the bout is to be fought (Review Focus 3).
--
-- WHAT DOES NOT CHANGE. No table, no column, no data.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- Two functions, SECURITY INVOKER, search_path pinned, closed to the web roles by name (execute
-- revoked from public, anon and authenticated), granted to the service role. They read and write
-- only tables the web roles cannot write (0247).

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
    where phase_id = p_phase and p_out in (red_registration_id, blue_registration_id)
    for update;
  select pm.id into seat_id
    from public.pool_members pm join public.pools p on p.id = pm.pool_id
   where p.phase_id = p_phase and pm.registration_id = p_out;
  if seat_id is null then
    return 'gone';
  end if;
  if not exists (
       select 1 from public.registrations r
        where r.id = p_in and r.tournament_id = ph.tournament_id
          and r.status in ('registered', 'checked_in')
     )
     or exists (
       select 1 from public.pool_members pm join public.pools p on p.id = pm.pool_id
        where p.phase_id = p_phase and pm.registration_id = p_in
     ) then
    return 'taken';
  end if;
  refusal := public.pool_seat_replace_refusal(p_phase, p_out);
  if refusal is not null then
    return refusal;
  end if;

  for old in
    select id, pool_id, match_number_label, red_registration_id, blue_registration_id, lice_id,
           scheduled_at, planned_duration_override_minutes
      from public.matches
     where phase_id = p_phase and p_out in (red_registration_id, blue_registration_id)
     order by match_number_label, id
  loop
    insert into public.matches (
      phase_id, pool_id, match_number_label, status, match_rules_id,
      red_registration_id, blue_registration_id, lice_id, scheduled_at,
      planned_duration_override_minutes
    )
    values (
      p_phase, old.pool_id, old.match_number_label, 'scheduled', p_match_rules,
      case when old.red_registration_id = p_out then p_in else old.red_registration_id end,
      case when old.blue_registration_id = p_out then p_in else old.blue_registration_id end,
      old.lice_id, old.scheduled_at, old.planned_duration_override_minutes
    )
    returning id into new_bout;
    update public.referee_assignments set match_id = new_bout where match_id = old.id;
    -- Its forfeits, cards and hits go with it (ON DELETE CASCADE, 0032, 0016).
    delete from public.matches where id = old.id;
  end loop;

  update public.pool_members set registration_id = p_in where id = seat_id;
  return 'done';
end;
$$;

comment on function public.pool_seat_replace_refusal(uuid, uuid) is
  'Why a Fighter''s seat of a pool round may not go to a reserve now: started, forfeit_recorded, or null (0316).';
comment on function public.replace_pool_seat(uuid, uuid, uuid, uuid) is
  'Gives a Fighter''s seat of a pool round to a reserve, her bouts replaced on their piste, time and referees, under the round''s lock: done, gone, taken, started or forfeit_recorded (0316).';

revoke execute on function public.pool_seat_replace_refusal(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.pool_seat_replace_refusal(uuid, uuid) to service_role;
revoke execute on function public.replace_pool_seat(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.replace_pool_seat(uuid, uuid, uuid, uuid) to service_role;

notify pgrst, 'reload schema';
