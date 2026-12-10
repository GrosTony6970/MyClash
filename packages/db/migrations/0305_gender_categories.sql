-- 0305: the gender of a Person is one of three values, or not said (team Tournaments, slice 7b
-- "women"; rulings 1224, 1322, 1326, 1327; the slice plan's Calls 47, 48 and 58, Race 17).
--
-- Marc's Event roster was imported from a CSV whose gender column says "F", "Homme", "Dames" and
-- once "male open". A team rule will count the women on the seats, so the column must say one
-- thing per Person: `woman`, `man`, `other`, or nothing (null, "not said"). Zoé's entry said "F":
-- it now says `woman`. The entry that said "male open" now says nothing: no spelling reads it.
--
-- WHAT CHANGES.
--   1. `persons.gender_category` (an Event's entry, the organiser's value) keeps what it said,
--      mapped to one of the three values by THE SPELLINGS below. A value no spelling reads
--      becomes null, and an empty or blank one too.
--   2. `global_persons.gender_category` (a Fighter's profile) is cleared, every row (ruling 1327).
--      Before 7b no Fighter could type a profile gender (`updateFighterSchema` had none): every
--      value stored there came from an organiser's entry through the resolver, from a super admin
--      or from a merge. Kept, the Fighter's next sign-in would make it hers, and the women rule
--      would lend it at another organiser's Event. From 7b on only the Fighter or a super admin
--      sets it, and a profile MyClash makes from an entry carries none (ruling 1326, the API).
--   3. Two CHECKs, `persons_gender_category_known` and `global_persons_gender_category_known`:
--      the column holds `woman`, `man` or `other`, or null.
--   A NOTICE says how many entries lost a value no spelling reads, and how many profiles were
--   cleared: a branch that fires leaves a trace.
--
-- THE SPELLINGS. Exact after trim and lower case, one list per value (Call 48); the API's one
-- owner is `GENDER_SPELLINGS` (apps/api/src/modules/persons/gender-category.ts), held equal to
-- this copy by `gender-spellings-sql-parity.test.ts`. The copy lives in a temporary function, made
-- and dropped by this file: both runners apply a file in one session (`migrate.mjs`, one
-- connection and one transaction per file; `replay-db-migrations.mjs`, one connection), so it
-- needs no grant and leaves nothing behind. The trim is JS `trim()`'s, not `btrim(p)`'s spaces
-- only (`pg_temp.gender_trim`: tab, line breaks, vertical tab, form feed, the no-break and other
-- Unicode spaces, the byte order mark), so an old "F" with a tab reads as an archive's does; the
-- parity test holds that set equal to the code's too.
--   woman: f, w, female, woman, women, femme, femmes, feminin, féminin, feminine, féminine, dame,
--          dames;
--   man:   m, h, male, man, men, homme, hommes, masculin, masculine;
--   other: other, autre, x, non-binary, non-binaire.
--
-- WHAT IS LOST. An entry's value no spelling reads ("male open", "Mixed", "Open"): it becomes not
-- said, and the NOTICE counts them. Every profile's gender: the Fighter sets hers again on her
-- profile. The HEMA Ratings results file read "male open" as `M` by a prefix; it now writes a
-- blank for that entry until the organiser sets it.
--
-- THE RACE (Race 17). Migrations run while the old API is still up. An old write of "F" that
-- commits after the mapping and before the CHECK would make the CHECK fail and stop the deploy. So
-- the file first locks both tables in ACCESS EXCLUSIVE mode: reads and writes wait for it (a few
-- seconds). Not a weaker mode: adding a CHECK takes ACCESS EXCLUSIVE in the same transaction, and
-- an old transaction holding ACCESS SHARE while it waits to write would deadlock with the raise. A
-- rarer deadlock across the two tables stays possible (the lock takes `persons`, then
-- `global_persons`): Postgres stops one side, a stopped migration rolls back whole, and the
-- redeploy runs it again. Named. After it, the old API's free text is refused until the new API
-- starts; the old resolver can still copy an entry's `woman`, `man` or `other` onto a profile it
-- mints in those seconds. Named. The migration wins.
--
-- WHAT DOES NOT CHANGE. No table, column, rule, grant, publication or function stays changed:
-- `persons` and `global_persons` stay closed as 0247 and 0272-0274 left them. No trigger runs on
-- either table's update. No `notify pgrst`: a CHECK changes no shape PostgREST caches. The score:
-- no ruleset reads a gender.

lock table public.persons, public.global_persons in access exclusive mode;

create function pg_temp.gender_trim(p text) returns text language sql immutable as $$
  select btrim(p, E' \t\n\u000b\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff')
$$;

create function pg_temp.gender_category_of(p text) returns text language sql immutable as $$
  select case
    when t in ('f', 'w', 'female', 'woman', 'women', 'femme', 'femmes', 'feminin', 'féminin',
               'feminine', 'féminine', 'dame', 'dames') then 'woman'
    when t in ('m', 'h', 'male', 'man', 'men', 'homme', 'hommes', 'masculin', 'masculine') then 'man'
    when t in ('other', 'autre', 'x', 'non-binary', 'non-binaire') then 'other'
    else null
  end
  from (select lower(pg_temp.gender_trim(p)) as t) as trimmed
$$;

do $$
declare
  unread   bigint;
  profiles bigint;
begin
  select count(*) into unread
    from public.persons
   where pg_temp.gender_trim(gender_category) <> '' and pg_temp.gender_category_of(gender_category) is null;
  select count(*) into profiles from public.global_persons where gender_category is not null;
  raise notice '0305: % entries held a gender no spelling reads, now not said; % profiles had a gender the Fighter never set, now cleared (ruling 1327)', unread, profiles;
end
$$;

update public.persons set gender_category = pg_temp.gender_category_of(gender_category) where gender_category is distinct from pg_temp.gender_category_of(gender_category);

update public.global_persons set gender_category = null where gender_category is not null;

alter table public.persons add constraint persons_gender_category_known check (gender_category in ('woman', 'man', 'other'));

alter table public.global_persons add constraint global_persons_gender_category_known check (gender_category in ('woman', 'man', 'other'));

-- The proof: it runs on every database, production included, and writes no row.
do $$
declare
  wrong text;
begin
  select string_agg(r.tbl || '.' || r.name, ', ') into wrong
    from (values ('public.persons', 'persons_gender_category_known'),
                 ('public.global_persons', 'global_persons_gender_category_known')) as r(tbl, name)
   where (select pg_get_constraintdef(c.oid) from pg_constraint c
           where c.conrelid = r.tbl::regclass and c.conname = r.name)
         is distinct from
         'CHECK ((gender_category = ANY (ARRAY[''woman''::text, ''man''::text, ''other''::text])))';
  if wrong is not null then
    raise exception '0305: a constraint is not as written: %', wrong;
  end if;

  select string_agg(quote_literal(s.spelling) || ' gave '
                    || coalesce(pg_temp.gender_category_of(s.spelling), 'null'), '; ') into wrong
    from (values ('F', 'woman'), (' Femme ', 'woman'), ('FÉMININ', 'woman'), ('H', 'man'),
                 ('male', 'man'), ('Autre', 'other'), ('X', 'other'), (E'\tF', 'woman'),
                 (E'F\n', 'woman'), (E'\u00a0Homme\u202f', 'man'), ('', null::text),
                 (E' \t\r\n', null::text), ('Mixed', null::text), ('male open', null::text))
                 as s(spelling, expected)
   where pg_temp.gender_category_of(s.spelling) is distinct from s.expected;
  if wrong is not null then
    raise exception '0305: a spelling is not read as written: %', wrong;
  end if;
end
$$;

drop function pg_temp.gender_category_of(text);
drop function pg_temp.gender_trim(text);
