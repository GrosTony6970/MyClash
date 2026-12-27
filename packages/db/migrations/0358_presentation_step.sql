-- 0358: a bout holds the step of its presentation (rulings 1822, 1823, 1828, 1829, 1843).
--
-- THE NEED. Before a final, the table referee presents the two Fighters on the big screen, step by
-- step, from the scoring pad. Every TV of the bout shows the same step, also one that is opened late
-- or reloaded: so the bout remembers it, and the organiser says which bouts have one.
--
-- WHAT CHANGES.
--   - `tournaments.presentation_from`: none, the final and the bronze bout (a new Tournament's), from
--     the semi-finals, or from the quarter-finals. Which bout that is, `@myclash/types/presentation`
--     says; nothing here knows a round.
--   - `matches.presentation_step`: 1 red, 2 blue, 3 both, 4 the comparison. Null: not presented.
--   - A trigger, the one owner of "only a bout that waits for its start, with both its sides, holds a
--     step": the status has many writers (the clock, a late press, a forfeit, a reset) and so have the
--     sides (a semi-final that is corrected empties the final, then fills it), and none has to
--     remember. A reset, or a side that comes back, brings nothing back.
--   - A trigger: a bout that starts ends the steps of the other bouts of its piste.
--   - `set_presentation_step(match, step)`: the press. One presentation on a piste at a time.
--
-- THE RACES, named. The press against the Start of the same bout: the press writes only a bout still
-- `scheduled`, so the one that comes second finds the other's write; after a Start it answers false.
-- Two presses on two bouts of one piste: they wait on the piste's row, and the last one stays. A press
-- on one bout against the Start of another one: each skips a row the other holds (`skip locked`) when it
-- ends the steps of the piste, so the two can never wait for each other. Postgres ends such a deadlock by
-- refusing one of the two, and it must never be the Start.
-- No unique index on (piste, step): moving a bout to another piste must never fail because of a step.
--
-- Security posture: invoker rights, search_path pinned, EXECUTE revoked from the public roles by name;
-- the press is the service role's alone. The columns follow their tables' own policies.

alter table public.tournaments
  add column presentation_from text not null default 'finals'
    constraint tournaments_presentation_from_known
      check (presentation_from in ('off', 'finals', 'semis', 'quarters'));

comment on column public.tournaments.presentation_from is
  'Which bouts the table can present on the big screen: none, or from this stage up to the final (ruling 1823).';

alter table public.matches
  add column presentation_step smallint
    constraint matches_presentation_step_known check (presentation_step between 1 and 4);

comment on column public.matches.presentation_step is
  'The step of the presentation on the big screen: 1 red, 2 blue, 3 both, 4 the comparison; null: none. Only a scheduled bout with both its sides holds one (ruling 1829).';

-- Its own step: whoever writes the status or a side, a bout that is not waiting holds none (1829), and
-- neither does one that lost a side. A side is a Registration or a team.
create function public.matches_step_ends_with_the_wait()
returns trigger
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  new.presentation_step := null;
  return new;
end;
$$;

revoke execute on function public.matches_step_ends_with_the_wait() from public, anon, authenticated;

create trigger matches_step_ends_with_the_wait
  before insert or update of status, presentation_step,
    red_registration_id, blue_registration_id, red_team_id, blue_team_id on public.matches
  for each row
  when (new.presentation_step is not null and (
    new.status <> 'scheduled'
    or coalesce(new.red_registration_id, new.red_team_id) is null
    or coalesce(new.blue_registration_id, new.blue_team_id) is null))
  execute function public.matches_step_ends_with_the_wait();

-- The other steps of its piste: a bout that starts ends them (1843).
create function public.matches_start_ends_piste_steps()
returns trigger
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  -- skip locked: a row somebody writes now is left as it is, and the Start does not wait. A press on
  -- it counts as made after this Start; another Start on it clears its own step.
  update public.matches set presentation_step = null where id in (
    select id from public.matches
      where lice_id = new.lice_id and id <> new.id and presentation_step is not null
      for no key update skip locked);
  return null;
end;
$$;

revoke execute on function public.matches_start_ends_piste_steps() from public, anon, authenticated;

create trigger matches_start_ends_piste_steps
  after update of status on public.matches
  for each row
  when (old.status = 'scheduled' and new.status in ('running', 'paused') and new.lice_id is not null)
  execute function public.matches_start_ends_piste_steps();

-- The press. True when the bout took it. "Stop" (null) is taken on a locked bout too, or nobody could
-- end its presentation. A bout that lost a side takes no step: it must not end the piste's other one.
-- The piste's row is locked first: two presses at once on two bouts of one piste come one after the
-- other, and the last one wins.
create function public.set_presentation_step(p_match uuid, p_step smallint)
returns boolean
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_lice uuid;
begin
  select lice_id into v_lice from public.matches where id = p_match;
  perform 1 from public.lices where id = v_lice for no key update;
  update public.matches set presentation_step = p_step
    where id = p_match and status = 'scheduled' and (p_step is null or (
      locked_at is null
      and coalesce(red_registration_id, red_team_id) is not null
      and coalesce(blue_registration_id, blue_team_id) is not null));
  if not found then
    return false;
  end if;
  if p_step is not null and v_lice is not null then
    -- skip locked: a bout that starts now holds its row and clears its own step. Waiting for it here,
    -- while its trigger waits for this one, would be a deadlock, and the Start must never lose it.
    update public.matches set presentation_step = null where id in (
      select id from public.matches
        where lice_id = v_lice and id <> p_match and presentation_step is not null
        for no key update skip locked);
  end if;
  return true;
end;
$$;

comment on function public.set_presentation_step(uuid, smallint) is
  'The table referee''s press: the bout takes the step (null: Stop) and the other bouts of its piste lose theirs. False when the bout is not waiting for its start, or is locked or without a side and the press is not a Stop (rulings 1828, 1829, 1843).';

revoke execute on function public.set_presentation_step(uuid, smallint) from public, anon, authenticated;
grant execute on function public.set_presentation_step(uuid, smallint) to service_role;

notify pgrst, 'reload schema';
