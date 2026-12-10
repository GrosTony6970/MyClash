-- 0308: a team out of its Tournament (team Tournaments, slice 8 "a team is out of the Tournament";
-- rulings 1337, 1338, 1341, 1343; the slice plan's Calls 80 and 98, Race 8).
--
-- Marc runs "Team Open". Lyon's captain says the team goes home after lunch. Marc takes Lyon out,
-- as Withdrawn. Later the jury disqualifies Paris: Marc takes Paris out, as Disqualified. Lyon
-- comes back the next morning: Marc brings it back. Lyon and Paris stay on every list, marked.
--
-- WHAT CHANGES.
--   1. `teams.out_status`: null = the team is in; `withdrawn` or `disqualified` = out, by the
--      organiser's hand only (ruling 1338). The two words of ruling 1341, held by the check
--      `teams_out_status_known` (0281's `case when ... then true else false end` style).
--   2. `teams.out_since`: when the current spell out began; null while the team is in. Tied to the
--      status by `teams_out_since_follows_status` (the shape of 0240's
--      `registrations_out_since_follows_status`): both null, or both set.
--   No "who" column (Call 80): the audit row of the take-out names who, and a user id column would
--   join the archive's list of actor columns.
--
-- WHO WRITES THEM. The API only, through the service role: the take-out and the bring-back doors
-- (slice 8, D3 and D4). No web role writes `teams` (0247), and this migration adds no write rule.
--
-- WHO READS THEM. The one roster read (`teams/team-roster-read.ts`, `TEAM_ROSTER_SELECT`), so the
-- Teams list, the public teams list and team page, the referee board and the schedule get the
-- status with no new read (Call 98); the bracket seeding owner and the draws (slice 8, D5-D7).
-- `anon` reads them with the rest of the row through `teams_select` (0281), on a published Event's
-- published Tournament: the public sees an out team, marked (ruling 1343). The status names no
-- person. No index: one Tournament's teams are read by `tournament_id`.
--
-- WHAT DOES NOT CHANGE. No table, rule, grant, publication or function. `teams` keeps RLS on and
-- its one read rule. 0240 and the Fighter's status code (`matches/fighter-status.service.ts`) gain
-- no team path: the team design forbids it (2026-11-13 team Tournaments design, :1761-1762,
-- decision 7). A team's status is these two columns, written by the API's own door. No row is
-- written by this migration: every team is in.
--
-- THE RACE (Race 8 of the slice plan). Migrations run while the old API is still up
-- (`infra/scripts/deploy.sh`). Two nullable columns with no default add no rewrite of the table;
-- the two checks scan the small `teams` table once, under the ALTER's own lock. The old API never
-- writes the columns, and its `select('*')` reads gain two keys no old reader reads. No lock
-- statement is needed.

alter table public.teams
  add column if not exists out_status text,
  add column if not exists out_since timestamptz;

alter table public.teams
  drop constraint if exists teams_out_status_known,
  add constraint teams_out_status_known check (case when out_status is null then true when out_status in ('withdrawn', 'disqualified') then true else false end),
  drop constraint if exists teams_out_since_follows_status,
  add constraint teams_out_since_follows_status check ((out_status is null) = (out_since is null));

comment on column public.teams.out_status is
  'A team out of its Tournament by the organiser''s hand (ruling 1338): withdrawn or disqualified (ruling 1341); null = in. Written by the API only.';
comment on column public.teams.out_since is
  'When the team''s current spell out began; null while it is in (teams_out_since_follows_status).';

-- The proof: it runs on every database, production included, reads the catalog only and writes
-- no row.
do $$
declare
  wrong text;
begin
  -- The two columns: their types, both nullable.
  select string_agg(c.name || ' is ' || coalesce(
           (select format_type(a.atttypid, a.atttypmod) || ' not null ' || a.attnotnull::text
              from pg_attribute a
             where a.attrelid = 'public.teams'::regclass
               and a.attname = c.name and not a.attisdropped),
           'missing'), '; ') into wrong
    from (values ('out_status', 'text'), ('out_since', 'timestamp with time zone')) as c(name, type)
   where (select format_type(a.atttypid, a.atttypmod) || ' not null ' || a.attnotnull::text
            from pg_attribute a
           where a.attrelid = 'public.teams'::regclass
             and a.attname = c.name and not a.attisdropped)
         is distinct from c.type || ' not null false';
  if wrong is not null then
    raise exception '0308: a column of teams is not as written: %', wrong;
  end if;

  -- Each check once on `teams`, by its deparsed text (read on a replay; Postgres lays a CASE out
  -- on several lines, hence the \n).
  select string_agg(r.name || ' is ' || coalesce(
           (select string_agg(pg_get_constraintdef(c.oid), ' | ') from pg_constraint c
             where c.conrelid = 'public.teams'::regclass and c.conname = r.name),
           'missing'), '; ') into wrong
    from (values
      ('teams_out_status_known',
       E'CHECK (\nCASE\n    WHEN (out_status IS NULL) THEN true\n    WHEN (out_status = ANY (ARRAY[''withdrawn''::text, ''disqualified''::text])) THEN true\n    ELSE false\nEND)'),
      ('teams_out_since_follows_status',
       'CHECK (((out_status IS NULL) = (out_since IS NULL)))')
    ) as r(name, def)
   where (select string_agg(pg_get_constraintdef(c.oid), ' | ') from pg_constraint c
           where c.conrelid = 'public.teams'::regclass and c.conname = r.name)
         is distinct from r.def;
  if wrong is not null then
    raise exception '0308: a check of teams is not as written: %', wrong;
  end if;
end
$$;

notify pgrst, 'reload schema';
