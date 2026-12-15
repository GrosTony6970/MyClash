-- 0317: a note of a name that entered a Pool bout says whether that side was already in the Pool
-- (Tournament wizard track, the "Own Pool" ruling of 2026-12-15: "leave Maya there").
--
-- Marie switches the "Own Pool" rule OFF and puts Maya by hand on Pool 1 as its referee; Maya fights
-- in Pool 1. Later Marie seats Paul in Pool 1, and every bout of the Pool is written again: new bouts
-- first, then the older ones deleted (`regeneratePoolMatches`). Each new bout names Maya, so 0311
-- notes her, and the worker took her duty away: she "fights in it". The operator's ruling: leave her
-- there. A referee placed on a Pool she already fought in keeps it when its bouts are written again.
--
-- WHAT CHANGES.
--   1. `bout_name_arrivals.already_in_pool` (boolean, false): true when the note is for a Pool bout
--      just INSERTED, and an older bout of the same Pool already names that side. "Older" is a bout
--      made by an earlier transaction (`created_at < now()`, `now()` being this one's start), so the
--      other bouts of the same write never count: a Pool made at once, or a Fighter newly seated, is
--      new to the Pool. A name written into an existing bout (an UPDATE: a draw into prepared Pools, a
--      result, a seat that moved) is never "already": the S2 part 1 rule stays, a referee whose name
--      is drawn into her own Pool loses that Pool.
--   2. `note_bout_names` sets it. Its trigger is not touched (0311's catalog check still holds).
--
-- The worker reads it (`arrivals-of-notes.ts`): a Pool duty is taken away only for a bout she
-- entered while new to that Pool. A duty on her own bout (hard rule 8) and a fight at the same time
-- elsewhere are judged as before.
--
-- THE RACE, named: a seat edit's new bouts are inserted while an older set is still there. Two edits
-- at once each see the other's set as older or not by the time their transactions began; either way
-- Maya was in the Pool, and a side new to the Pool has no older bout in it.
--
-- WHAT DOES NOT CHANGE. No row; every note there is reads false, as the worker read it before. No
-- grant: the table stays closed (RLS on, no rule), the function SECURITY INVOKER, search_path pinned.

alter table public.bout_name_arrivals
  add column if not exists already_in_pool boolean not null default false;

comment on column public.bout_name_arrivals.already_in_pool is
  'A Pool bout just inserted, whose side an older bout of the same Pool already names: entering it takes no Pool duty away (0317).';

create or replace function public.note_bout_names()
returns trigger
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  -- An id is one Registration or one team, never both: the two kinds share one list.
  v_before uuid[] := '{}';
begin
  if tg_op = 'UPDATE' then
    v_before := array_remove(
      array[old.red_registration_id, old.blue_registration_id, old.red_team_id, old.blue_team_id],
      null);
  end if;

  insert into public.bout_name_arrivals (event_id, match_id, registration_id, team_id, already_in_pool)
  select t.event_id, new.id, side.registration_id, side.team_id,
         tg_op = 'INSERT' and new.pool_id is not null and exists (
           select 1
             from public.matches older
            where older.pool_id = new.pool_id
              and older.id <> new.id
              and older.created_at < now()
              and coalesce(side.registration_id, side.team_id) in
                  (older.red_registration_id, older.blue_registration_id,
                   older.red_team_id, older.blue_team_id))
    from (values (new.red_registration_id, new.red_team_id),
                 (new.blue_registration_id, new.blue_team_id)) as side(registration_id, team_id)
    join public.phases p on p.id = new.phase_id
    join public.tournaments t on t.id = p.tournament_id
   where coalesce(side.registration_id, side.team_id) is not null
     and coalesce(side.registration_id, side.team_id) <> all (v_before);

  return null;
end;
$$;

comment on function public.note_bout_names() is
  'Notes each side a bout did not have before, and whether an older bout of its Pool already names it, for the worker to check that Person''s referee duties (0311, 0317).';

-- `create or replace` keeps the grants 0311 set; said again, as each function migration does.
revoke all on function public.note_bout_names() from public;
revoke execute on function public.note_bout_names() from anon, authenticated;
grant execute on function public.note_bout_names() to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'bout_name_arrivals'
       and column_name = 'already_in_pool' and is_nullable = 'NO'
       and column_default = 'false')
  then
    raise exception '0317: bout_name_arrivals.already_in_pool is not as written';
  end if;
  if position('already_in_pool' in pg_get_functiondef('public.note_bout_names()'::regprocedure)) = 0 then
    raise exception '0317: note_bout_names does not set already_in_pool';
  end if;
end;
$$;
