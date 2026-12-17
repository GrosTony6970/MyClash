-- 0324: a stock of weapons per team Tournament, the Armoury (multi-weapon team Tournament, slice 2
-- "the stock"; rulings 1406, 1421, 1422; the armoury spec's calls 3, 11, 12, 13).
--
-- Léa runs "Team Multi-weapon" for Lyon AMHE. Before each Match the Fighters roll for a weapon from
-- a rack: 4 longswords, 3 sideswords, 2 rapiers, 2 "sidesword + rotella" (her own name). She lists
-- those weapons and their counts once, on the Team rules tab. A later slice rolls from it.
--
-- WHAT CHANGES.
--   1. `tournaments.armoury`, the stock: an ordered list of `{ name, count }`, null for "this
--      Tournament has no Armoury". `jsonb`: a list of pairs. A column of the Tournament, not a table
--      of its own: a stock names no person, so it is read with the Tournament's row as the weapon
--      per seat is (spec, "Points the plan settled" 2), and a bout summary needs no extra read.
--   2. `tournaments_armoury_shape`, the shape only: null, or a list of 1 to 20 entries (call 12).
--      The `case` fixes the order: `jsonb_array_length` raises on an object, and SQL does not
--      promise to evaluate `and` from left to right.
--   3. `tournaments_one_weapon_source`: a Tournament has an Armoury or a weapon per seat, not both
--      (call 3). `seat_weapons` is `text[] not null` (0307); `{}` and `{NULL}` hold no label.
--
-- WHO CHECKS THE NAMES AND COUNTS. A CHECK reads no catalog, so the rest is the API's
-- (`events/armoury-stock.ts`, `@myclash/types/armoury`): each name 1 to 60 characters, no name
-- twice (case and spaces ignored), each count 1 to 99, a name of the shared weapon list stored in
-- its spelling, any other kept as typed (call 11). The API also refuses an Armoury on an individual
-- Tournament and empties it on a switch to individual (`events/tournament-kind.ts`). Hard rule 5:
-- names and counts, never a formula.
--
-- WHO READS IT. The Team rules tab and, from the call's slice, the Armoury page and the roll's
-- database function. Read with the rest of the row by anon on a public Tournament
-- (`tournaments_select`, 0203): a stock names no person, and no public page shows it. No index:
-- nothing searches it.
--
-- WHAT DOES NOT CHANGE. No table, rule, grant, publication or function. `tournaments` keeps RLS on
-- and its read rule; no web role writes it (0247).
--
-- THE RACE. Two tabs save at once, one an Armoury and the other a weapon per seat. The API reads the
-- row, checks the pair, then writes in a separate update (`events.service.ts`, `updateTournament`),
-- so both checks can pass on the old row. `tournaments_one_weapon_source` refuses the second write
-- (23514), which the API answers as 400 `armoury_with_seat_weapons`. Migrations run while the old
-- API is still up (`infra/scripts/deploy.sh`): a nullable column with no default is added with no
-- rewrite; the two CHECKs scan the table once, under the ALTER's own lock (`tournaments` is small),
-- and every row passes them (the column is null). The old API never writes the column, and its
-- `select('*')` reads gain one key no old reader reads. No lock statement is needed.

alter table public.tournaments add column if not exists armoury jsonb;

alter table public.tournaments drop constraint if exists tournaments_armoury_shape, add constraint tournaments_armoury_shape check (armoury is null or case when jsonb_typeof(armoury) = 'array' then jsonb_array_length(armoury) between 1 and 20 else false end);

alter table public.tournaments drop constraint if exists tournaments_one_weapon_source, add constraint tournaments_one_weapon_source check (armoury is null or cardinality(array_remove(seat_weapons, null)) = 0);

comment on column public.tournaments.armoury is
  'The Armoury of a team Tournament: an ordered list of {name, count}, 1 to 20 entries; null for no Armoury. Names and counts only. The API checks each name (1-60 characters, no duplicate) and count (1-99). Never set with a weapon per seat (tournaments_one_weapon_source).';

-- The proof: it runs on every database, production included, and writes no row.
do $$
declare
  wrong text;
  shape text;
  source text;
  ok boolean;
  twenty jsonb := (select jsonb_agg(jsonb_build_object('name', 'Weapon ' || i, 'count', 1)) from generate_series(1, 20) i);
  twenty_one jsonb := (select jsonb_agg(jsonb_build_object('name', 'Weapon ' || i, 'count', 1)) from generate_series(1, 21) i);
begin
  -- The new column: its type, nullable, no default.
  select coalesce(
           (select format_type(a.atttypid, a.atttypmod) || ' not null ' || a.attnotnull::text
                   || ' default ' || coalesce(pg_get_expr(d.adbin, d.adrelid), 'none')
              from pg_attribute a
              left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
             where a.attrelid = 'public.tournaments'::regclass
               and a.attname = 'armoury' and not a.attisdropped),
           'missing') into wrong;
  if wrong <> 'jsonb not null false default none' then
    raise exception '0324: tournaments.armoury is not as written: %', wrong;
  end if;

  -- The two checks, by their deparsed text (a CASE deparses over several lines: spaces collapsed).
  select regexp_replace(pg_get_constraintdef(c.oid), '\s+', ' ', 'g') into shape
    from pg_constraint c
   where c.conrelid = 'public.tournaments'::regclass
     and c.conname = 'tournaments_armoury_shape';
  if shape is distinct from 'CHECK (((armoury IS NULL) OR CASE WHEN (jsonb_typeof(armoury) = ''array''::text) THEN ((jsonb_array_length(armoury) >= 1) AND (jsonb_array_length(armoury) <= 20)) ELSE false END))' then
    raise exception '0324: tournaments_armoury_shape is not as written: %', coalesce(shape, 'missing');
  end if;
  select pg_get_constraintdef(c.oid) into source
    from pg_constraint c
   where c.conrelid = 'public.tournaments'::regclass
     and c.conname = 'tournaments_one_weapon_source';
  if source is distinct from 'CHECK (((armoury IS NULL) OR (cardinality(array_remove(seat_weapons, NULL::text)) = 0)))' then
    raise exception '0324: tournaments_one_weapon_source is not as written: %', coalesce(source, 'missing');
  end if;

  -- The stored checks' own expressions, never retyped.
  shape := substring(shape from '^CHECK \((.*)\)$');
  source := substring(source from '^CHECK \((.*)\)$');

  execute format('select %s from (select $1::jsonb as armoury) s', shape) into ok using null::jsonb;
  if ok is distinct from true then
    raise exception '0324: the shape check refuses no Armoury (answer %)', ok;
  end if;
  execute format('select %s from (select $1::jsonb as armoury) s', shape) into ok using twenty;
  if ok is distinct from true then
    raise exception '0324: the shape check refuses 20 weapon types (answer %)', ok;
  end if;
  execute format('select %s from (select $1::jsonb as armoury) s', shape) into ok using '[]'::jsonb;
  if ok is distinct from false then
    raise exception '0324: the shape check takes an empty Armoury (answer %)', ok;
  end if;
  execute format('select %s from (select $1::jsonb as armoury) s', shape) into ok using '{}'::jsonb;
  if ok is distinct from false then
    raise exception '0324: the shape check takes an object (answer %)', ok;
  end if;
  execute format('select %s from (select $1::jsonb as armoury) s', shape) into ok using twenty_one;
  if ok is distinct from false then
    raise exception '0324: the shape check takes 21 weapon types (answer %)', ok;
  end if;

  execute format('select %s from (select $1::jsonb as armoury, $2::text[] as seat_weapons) s', source)
    into ok using '[{"name":"Rapier","count":2}]'::jsonb, '{}'::text[];
  if ok is distinct from true then
    raise exception '0324: an Armoury with no weapon per seat is refused (answer %)', ok;
  end if;
  execute format('select %s from (select $1::jsonb as armoury, $2::text[] as seat_weapons) s', source)
    into ok using '[{"name":"Rapier","count":2}]'::jsonb, '{NULL}'::text[];
  if ok is distinct from true then
    raise exception '0324: an Armoury with an empty weapon per seat is refused (answer %)', ok;
  end if;
  execute format('select %s from (select $1::jsonb as armoury, $2::text[] as seat_weapons) s', source)
    into ok using '[{"name":"Rapier","count":2}]'::jsonb, '{Rapier}'::text[];
  if ok is distinct from false then
    raise exception '0324: an Armoury beside a weapon per seat is taken (answer %)', ok;
  end if;
  execute format('select %s from (select $1::jsonb as armoury, $2::text[] as seat_weapons) s', source)
    into ok using null::jsonb, '{Rapier}'::text[];
  if ok is distinct from true then
    raise exception '0324: a weapon per seat with no Armoury is refused (answer %)', ok;
  end if;
end
$$;

notify pgrst, 'reload schema';
