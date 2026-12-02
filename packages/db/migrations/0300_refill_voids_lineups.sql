-- 0300: a bracket re-fill voids the line-ups of the bout it changes (team Tournaments, slice 2a;
-- ruling 1199).
--
-- Lyon's "Who starts?" row reaches a bracket bout before its Start. The organiser then re-fills the
-- bracket, and Paris takes Lyon's place in that bout. Lyon's row stayed as it was: the line-up door
-- asks "is this team a side of the bout" only when a row is written (0296). Had the bout been
-- fought, the member pages would credit a Lyon member with a bout Lyon never fought.
--
-- WHAT CHANGES.
--   1. `matches_refill_voids_lineups`, AFTER UPDATE OF red_team_id, blue_team_id ON matches, FOR EACH
--      ROW, WHEN the bout's PAIR of teams changes. Every writer of a team side of a bout that exists
--      is covered by this one owner: the slot write of the bracket (the winner's advance, the
--      organiser's slot edit, the fill), the clearing of a bout fed by a result that changed, and
--      the reseed of round one. Not a re-fill, and the WHEN says so: the colour swap
--      (`swap_exchange_sides`, 0294) exchanges the two columns and keeps the pair, and so does a
--      write that puts the slot's order back over a swapped bout; a write of the same two teams
--      changes nothing. Filling an empty side is no re-fill either: Lyon wins its quarter-final,
--      its semi-final is (Lyon, none); the other quarter-final ends and writes (Lyon, Paris).
--      Nothing was replaced, so Lyon's row stays: the WHEN skips a write where each side stays or
--      goes from none to a team. A team replaced, or a side cleared (a team to none, as the
--      clearing of a fed bout does), still voids; a fill after a clear finds the rows voided by
--      the clear. An individual bout has no team before or after: it never fires there.
--   2. Its function voids every line-up row of the bout that is not voided yet,
--      `voided_reason = 'refill'`, as a reset does with 'reset'. The partial key of a turn (0296)
--      then lets the bout start again at turn 1.
--   3. It also empties the slot stamps of the bout's VOIDED hits (0297); their numbers stay. Lyon
--      fights Paris; the bout is reset, so its hits are voided but keep Lyon's stamps; a corrected
--      result moves Lyon out of the bracket; the organiser deletes Lyon. The delete takes Lyon's
--      Slots, and a voided hit of a bout Lyon is not in any more still named one: refused at commit
--      (23503), with nothing the organiser could remove. A hit that still counts keeps its stamp
--      whatever happens. A re-filled bout holds voided hits only, BY THE ORDER OF ONE WRITER: the
--      clearing of a fed bout empties it fought or not, but a result taken back first reverts each
--      fought bout and voids its hits (`onMatchUncompleted`: `revertFought`, then the clearing); the
--      other writers refuse or leave a started bout, and the reseed reads scheduled bouts only. A
--      writer that changed that order would leave a stamp on a counted hit of a bout its team left.
--      Cards and protests need nothing: their `team_id` takes them by cascade with the team (0282).
--
-- THE RACE. A line-up write and a re-fill of its bout at once. `record_match_lineup` reads the
-- bout's teams FOR SHARE before it writes (0296); the re-fill's UPDATE takes FOR NO KEY UPDATE,
-- which conflicts with it, so the two are serialised in either order. A re-fill that holds the bout
-- first makes the write wait, read the new teams and refuse `lineup_not_a_side`. A write that holds
-- the bout first makes the re-fill wait until it commits; the re-fill then updates the bout, and
-- this trigger's void sees the new row (READ COMMITTED: each statement of the trigger takes a new
-- snapshot) and voids it. The line-up's own key on the bout takes FOR KEY SHARE only, which the
-- re-fill does not wait on: without the FOR SHARE, a new row written at once would stay live on a
-- bout its team left. The lock order is the bout, then its line-up rows, on both sides: no deadlock.
--
-- WHAT DOES NOT CHANGE. No table, no column, no rule, no grant on a table. No row is written by the
-- migration. The score: a stamp and a line-up are read by no ruleset.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- One trigger function, SECURITY INVOKER, VOLATILE, search_path pinned, closed to the web roles
-- (execute revoked from public, then from anon and authenticated by name, granted to service_role).
-- It writes rows of the bout the caller's update changes, and nothing else.

create or replace function public.matches_refill_voids_lineups()
returns trigger
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
begin
  update public.match_lineups l
     set voided = true,
         voided_reason = 'refill'
   where l.match_id = new.id
     and not l.voided;

  -- Only a voided hit: one that counts keeps its stamp (see the header for why none is here).
  update public.exchanges e
     set red_team_slot_id = null,
         blue_team_slot_id = null
   where e.match_id = new.id
     and e.voided
     and (e.red_team_slot_id is not null or e.blue_team_slot_id is not null);

  return null;
end;
$$;

comment on function public.matches_refill_voids_lineups() is
  'A bout whose pair of teams changes voids its line-ups and empties the stamps of its voided hits (0300, ruling 1199).';

revoke all on function public.matches_refill_voids_lineups() from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.matches_refill_voids_lineups() from anon, authenticated;

grant execute on function public.matches_refill_voids_lineups() to service_role;

drop trigger if exists matches_refill_voids_lineups on public.matches;
create trigger matches_refill_voids_lineups
  after update of red_team_id, blue_team_id on public.matches
  for each row
  when (
    (old.red_team_id is distinct from new.red_team_id
      or old.blue_team_id is distinct from new.blue_team_id)
    and not (old.red_team_id is not distinct from new.blue_team_id
             and old.blue_team_id is not distinct from new.red_team_id)
    and not ((old.red_team_id is null or old.red_team_id is not distinct from new.red_team_id)
             and (old.blue_team_id is null or old.blue_team_id is not distinct from new.blue_team_id))
  )
  execute function public.matches_refill_voids_lineups();

-- Prove it landed, from the catalog only (it also runs on production: no row is written). The
-- trigger once, AFTER UPDATE of the two team columns, row level, with its WHEN as written; the
-- function's posture.
do $$
declare
  t record;
  -- As Postgres prints it back: `a is not distinct from b` reads `NOT (a IS DISTINCT FROM b)`.
  wanted_when text :=
    '(((old.red_team_id IS DISTINCT FROM new.red_team_id) OR (old.blue_team_id IS DISTINCT FROM '
    'new.blue_team_id)) AND (NOT ((NOT (old.red_team_id IS DISTINCT FROM new.blue_team_id)) AND '
    '(NOT (old.blue_team_id IS DISTINCT FROM new.red_team_id)))) AND (NOT (((old.red_team_id IS '
    'NULL) OR (NOT (old.red_team_id IS DISTINCT FROM new.red_team_id))) AND ((old.blue_team_id IS '
    'NULL) OR (NOT (old.blue_team_id IS DISTINCT FROM new.blue_team_id))))))';
begin
  if (select count(*) from pg_trigger
       where tgrelid = 'public.matches'::regclass and tgname = 'matches_refill_voids_lineups'
         and not tgisinternal) <> 1 then
    raise exception '0300: the trigger matches_refill_voids_lineups is missing';
  end if;

  select tr.tgtype, tr.tgfoid, tr.tgenabled,
         (select array_agg(a.attname::text order by a.attname)
            from unnest(tr.tgattr) as k(attnum)
            join pg_attribute a on a.attrelid = tr.tgrelid and a.attnum = k.attnum) as cols,
         substring(pg_get_triggerdef(tr.oid) from 'WHEN \((.*)\) EXECUTE') as when_text
    into t
    from pg_trigger tr
   where tr.tgrelid = 'public.matches'::regclass and tr.tgname = 'matches_refill_voids_lineups';

  -- tgtype 17 = ROW (1) + UPDATE (16), not BEFORE (2): an AFTER UPDATE row trigger.
  if t.tgtype <> 17
     or t.tgfoid <> 'public.matches_refill_voids_lineups()'::regprocedure
     or t.tgenabled <> 'O'
     or t.cols is distinct from array['blue_team_id', 'red_team_id'] then
    raise exception '0300: matches_refill_voids_lineups is not an enabled AFTER UPDATE OF red_team_id, blue_team_id row trigger of its function';
  end if;
  if t.when_text is distinct from wanted_when then
    raise exception '0300: the WHEN of matches_refill_voids_lineups is not as written: %', t.when_text;
  end if;

  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.matches_refill_voids_lineups()'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0300: matches_refill_voids_lineups is not VOLATILE, not SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
