-- 0307: a weapon label per number on a team Tournament (team Tournaments, slice 7c "a weapon label
-- per seat"; rulings 1225, 1317, 1334; the slice plan's Calls 60 and 61).
--
-- Marc runs "Team Mixed" (weapon Longsword, teams of 3). He names a weapon per number: number 1
-- Longsword, number 2 Rapier, number 3 Sabre. Each Fighter then shows the label of the number she
-- fights as, on the Teams screen, the tablet and the hall TV. A label decides nothing: scoring and
-- the rating rules use the Tournament's one weapon (ruling 1317). Real per-weapon scoring is out.
--
-- WHAT CHANGES.
--   1. `tournaments.seat_weapons`, a list by number: entry N is number N's label, null for no
--      label. `{}` (no label) by default. A column of its own, not a key of `team_rules` (a label is
--      no rule and has no judge) nor of `ruleset_config` (it moves no fingerprint of the rules).
--      `text[]`, not `jsonb`: a flat list of names.
--   2. `tournaments_seat_weapons_shape`, the shape only: at most 10 entries (ruling 1115: seats and
--      Reserves at most 10, so no number past 10), one dimension, no empty string. A null entry is
--      allowed: it is a number with no label.
--
-- WHO CHECKS THE NAMES. A CHECK reads no table, so the weapon catalog is the API's: each new label
-- must be an active `weapon_catalog` name, stored in the catalog's spelling; an unchanged label of
-- its number is kept even when its weapon left the catalog (`events/seat-weapons.ts`). The API also
-- refuses a label on an individual Tournament and empties the list on a switch to individual
-- (`events/tournament-kind.ts`). Hard rule 5: a name from a closed list, never code.
--
-- WHO READS IT. The pad's bout summary (`matches/match-summaries.ts`), the hall TV's payload
-- (`staff/staff.service.ts`), the Teams page and the Team rules tab, each through a select it
-- already makes. Read with the rest of the row, by anon on a public Tournament
-- (`tournaments_select`): a label names no person. No index: nothing searches it.
--
-- WHAT DOES NOT CHANGE. No table, rule, grant, publication or function. `tournaments` keeps RLS on
-- and its read rule; no web role writes it (0247).
--
-- THE RACE (Race 22 of the slice plan). Migrations run while the old API is still up
-- (`infra/scripts/deploy.sh`). A constant default adds the column with no rewrite of the table; the
-- CHECK scans the table once, under the ALTER's own lock (`tournaments` is small). The old API never
-- writes the column, and its `select('*')` reads gain one key no old reader reads. No lock
-- statement is needed.

alter table public.tournaments add column if not exists seat_weapons text[] not null default '{}';

alter table public.tournaments drop constraint if exists tournaments_seat_weapons_shape, add constraint tournaments_seat_weapons_shape check (cardinality(seat_weapons) <= 10 and coalesce(array_ndims(seat_weapons), 1) = 1 and array_position(seat_weapons, '') is null);

comment on column public.tournaments.seat_weapons is
  'A weapon label per Slot number of a team Tournament: entry N is number N''s label, null for none; {} for no label. A label only: scoring and the rating rules use the weapon column (ruling 1317). The API checks each name against weapon_catalog.';

-- The proof: it runs on every database, production included, and writes no row.
do $$
declare
  wrong text;
  predicate text;
  ok boolean;
begin
  -- The new column: its type, not null, its default.
  select coalesce(
           (select format_type(a.atttypid, a.atttypmod) || ' not null ' || a.attnotnull::text
                   || ' default ' || coalesce(pg_get_expr(d.adbin, d.adrelid), 'none')
              from pg_attribute a
              left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
             where a.attrelid = 'public.tournaments'::regclass
               and a.attname = 'seat_weapons' and not a.attisdropped),
           'missing') into wrong;
  if wrong <> 'text[] not null true default ''{}''::text[]' then
    raise exception '0307: tournaments.seat_weapons is not as written: %', wrong;
  end if;

  -- The check, by its deparsed text.
  select coalesce(pg_get_constraintdef(c.oid), 'missing') into wrong
    from pg_constraint c
   where c.conrelid = 'public.tournaments'::regclass
     and c.conname = 'tournaments_seat_weapons_shape';
  if wrong is distinct from 'CHECK (((cardinality(seat_weapons) <= 10) AND (COALESCE(array_ndims(seat_weapons), 1) = 1) AND (array_position(seat_weapons, ''''::text) IS NULL)))' then
    raise exception '0307: tournaments_seat_weapons_shape is not as written: %', coalesce(wrong, 'missing');
  end if;

  -- A null entry: PostgREST's JSON of a text[] with a null is the array literal's `to_json`.
  if to_json(array[null, 'Rapier']::text[])::text <> '[null,"Rapier"]' then
    raise exception '0307: a text[] with a null entry reads as %, not [null,"Rapier"]',
      to_json(array[null, 'Rapier']::text[])::text;
  end if;

  -- The stored check's own expression, never retyped: it takes a null entry and refuses ''.
  predicate := substring(wrong from '^CHECK \((.*)\)$');
  execute format('select %s from (select $1::text[] as seat_weapons) s', predicate)
    into ok using array[null, 'Rapier']::text[];
  if ok is distinct from true then
    raise exception '0307: the shape check refuses a null entry (answer %)', ok;
  end if;
  execute format('select %s from (select $1::text[] as seat_weapons) s', predicate)
    into ok using array[''::text];
  if ok is distinct from false then
    raise exception '0307: the shape check takes an empty name (answer %)', ok;
  end if;
end
$$;

notify pgrst, 'reload schema';
