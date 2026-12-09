-- 0304: team rules on a team Tournament, the ratings frozen when a member is named, and the teams
-- the organiser accepts as they are (team Tournaments, slice 7a "team rules"; rulings 1218-1223,
-- 1315, 1316; the slice plan's Calls 6, 26, 31, 34, 36 and 37).
--
-- Marc runs a team Tournament with the rule "the three best ratings add up to 6000 at most". He
-- names Anna on Lyon: the API reads her rating (longsword 1490), and the roster write stores it
-- with the roster, in one call. It is the rating of the day she was named (ruling 1223): a later
-- save that keeps her keeps it. Lyon breaks the cap; Marc accepts the team as it is, and the
-- acceptance is stored with the roster and the rule it was given for (ruling 1220).
--
-- WHAT CHANGES.
--   1. `tournaments.team_rules`: the Tournament's list of team rules, `[]` (no rule) by default,
--      a JSON array by its check. Kinds from a closed list with numbers, no id and no person (hard
--      rule 5: the API's Zod schema validates a write; the reader in `@myclash/types/team-rules`
--      never throws on what it finds). Read with the rest of the row, by anon on a public
--      Tournament (`tournaments_select`). No index: nothing searches it.
--   2. `team_member_ratings`: one row per member of a team, her rating of the Tournament's weapon
--      when she was named (`rating` null: unrated). One per team and Person. The number only, no
--      HEMA Ratings id: erasure deletes the row (Call 31), because the number names an erased
--      Person on another public site.
--   3. `team_rule_exceptions`: one row per team and kind of rule, the organiser's "accept as it
--      is". It keeps the status he accepted (`breaks` or `missing`: an acceptance holds only while
--      the finding is still that, Call 34), the roster key and the rule key of what he accepted
--      (the API computes both and compares them at each read), who, and when. Its kind check holds
--      the six kinds of 7a, `size` among them: the API decides when a `size` finding may be
--      accepted (Call 36); the check refuses only a kind that does not exist. 7b widens it.
--   4. The roster write is dropped and made again with two more parameters, `p_ratings` and
--      `p_accepts`, each `[]` by default (THE WRITE). A caller that sends three still runs. The old
--      signature goes: PostgREST would find two functions of one name.
--   5. A new write for "Refresh ratings", `refresh_team_member_ratings` (THE WRITE, Call 37).
--   6. The force delete's release of a Person's seats (0298) also deletes her frozen ratings (THE
--      FORCE DELETE).
--
-- THE KEYS. Every key of the two tables CASCADEs: a team delete takes its ratings and its
-- acceptances, a Person delete her ratings. A CASCADE key never refuses, so the trigger-order trap
-- of 0237 does not apply (a team and a Person die from one Event). `accepted_by_user_id` keeps no
-- key, as `match_lineups.by_user_id` (0296): an account outlives the Event. An index on
-- `team_member_ratings.person_id`, for the Person delete and the erasure; the unique keys cover
-- `team_id` on both tables.
--
-- THE WRITE.
--   The roster write: its body as 0298, unchanged, then in the same transaction:
--     a. the rating rows of the members who left the team are deleted (Call 6);
--     b. each rating sent for a member the call names is inserted. A member who has a row of the
--        weapon sent keeps it: the rating of the day she was named (ruling 1223). A row of another
--        weapon is replaced: the API judged her "not taken" (Call 6, `teamFactsOf`) and rated her,
--        and the list must read the rating the save was judged on. A rating for a Person the call
--        does not name is not stored;
--     c. each acceptance sent is inserted, or replaces the stored one of its team and kind.
--   "Refresh ratings": a Tournament and the ratings read again, `(team_id, person_id, weapon,
--   rating)`. It locks the Tournament's teams FOR SHARE, in id order. Then, in one statement, it
--   writes only the rows whose team is of that Tournament and whose Person holds a live row of that
--   team, replacing a stored one, and it answers how many rows it wrote.
--
-- THE RACES.
--   Two saves of one team: 0298's lock on the team row orders them; the later wins the roster
--   whole, and a member both name keeps the rating of the first, of the weapon in force.
--   A refresh and a save of one team (Call 37): the save holds its team row FOR UPDATE (0298), the
--   refresh takes the Tournament's team rows FOR SHARE, so one waits for the other. The refresh's
--   insert is a new statement: under READ COMMITTED it reads the rows the save committed while the
--   lock waited, and skips a member the save removed. A refresh that runs first writes the row;
--   the save that drops the member then deletes it (THE WRITE, a).
--   A refresh and a force delete (THE FORCE DELETE): the release reads the Person's teams and
--   locks them FOR UPDATE, in id order, before her seats, so a refresh of one of them waits for it
--   and then reads her seats gone: it writes no row for her. A refresh that runs first writes her
--   row; the release then deletes it. So, for each team she held when the release began, neither
--   race leaves a rating row that names a Person who holds no row of its team, and an archive of
--   the Tournament stays restorable (its Persons come from `team_slots`; `danglingReferences`
--   checks `team_member_ratings.person_id`).
--   No deadlock: every one of the three writes takes its team locks before any other row lock, in
--   id order (the roster write locks one team; the refresh takes no seat lock), so none of them
--   waits on another in a circle.
--   Named, not fixed (three acts within milliseconds): a save seats her on a team W of another
--   Tournament and commits after the release read her teams but before it locks her seats, while
--   a refresh of W's Tournament runs. The release holds no lock on W. Its seat lock sees the new
--   seat and clears it, but the refresh read that seat as live: it waits on the rating row the
--   release deletes, then writes it again once the release commits. The orphan rating comes back,
--   and an archive of W's Tournament taken then cannot be restored.
--   Two refreshes at once: FOR SHARE locks do not exclude each other; the inserts go in key order,
--   so they meet on the first key and never deadlock (0291's lesson).
--   A rule saved between the API's check and the roster write does not stop that roster: the next
--   read of the Teams list shows the finding.
--
-- THE FORCE DELETE. A Person's force delete (ruling 1181) is several calls: the release of her
--   seats first, the Person last. Before 0304 her rating rows went only with the Person. If a step
--   between failed, she held no seat and kept a rating row; a Tournament archive taken then has no
--   such Person (its Persons come from `registrations` and `team_slots`), `danglingReferences`
--   finds the row, and the archive cannot be restored. So the release deletes them in its own
--   transaction. It first locks her teams (THE RACES); its body is 0298's otherwise, and its
--   posture too.
--
-- WHAT DOES NOT CHANGE. No existing column, rule or grant changes: `tournaments` gains one column
-- (1 above), and two existing functions are made again (4 and 6 above). The roster write's
-- refusals, its locks and the rows it keeps or retires (0298). The score: no ruleset reads a team
-- rule, a rating or an acceptance, and `team_rules` is a column of its own, not in
-- `ruleset_config`, so no fingerprint of the rules moves. No row is written by this migration.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- Two new tables, RLS on and NO rule: closed, on purpose (hard rule 4). Only the API reads and
-- writes them, through the service role. Every write is revoked from both web roles and PUBLIC by
-- this migration itself: 0247 changes the default privileges only when the migration role may, so
-- the proof below rests on this revoke. No publication. Three functions, as 0298: SECURITY INVOKER,
-- search_path pinned, and all three grant statements. The image grants EXECUTE to anon and
-- authenticated BY NAME on every new function (0184), so they are revoked by name.

-- A guard: this migration writes no row, so no deferred check is pending (as 0298).
set constraints all immediate;

alter table public.tournaments
  add column if not exists team_rules jsonb not null default '[]';

alter table public.tournaments
  drop constraint if exists tournaments_team_rules_is_list,
  add constraint tournaments_team_rules_is_list check (jsonb_typeof(team_rules) = 'array');

create table if not exists public.team_member_ratings (
  id        uuid primary key default gen_random_uuid(),
  team_id   uuid not null references public.teams (id) on delete cascade,
  person_id uuid not null references public.persons (id) on delete cascade,
  weapon    text not null,
  rating    numeric,
  rated_at  timestamptz not null default now(),
  constraint team_member_ratings_rating_not_negative check (rating is null or rating >= 0),
  constraint team_member_ratings_one_per_member unique (team_id, person_id)
);

create index if not exists team_member_ratings_person_id_idx
  on public.team_member_ratings (person_id);

create table if not exists public.team_rule_exceptions (
  id                  uuid primary key default gen_random_uuid(),
  team_id             uuid not null references public.teams (id) on delete cascade,
  kind                text not null,
  status              text not null,
  roster_key          text not null,
  rule_key            text not null,
  accepted_by_user_id uuid not null,
  accepted_at         timestamptz not null default now(),
  constraint team_rule_exceptions_kind_known check (kind in ('size', 'reserves', 'club_same', 'club_mixed', 'member_rating', 'team_rating_total')),
  constraint team_rule_exceptions_status_known check (status in ('breaks', 'missing')),
  constraint team_rule_exceptions_one_per_kind unique (team_id, kind)
);

comment on table public.team_member_ratings is
  'The rating of the Tournament''s weapon of each member of a team, frozen when she was named (0304, ruling 1223). Only the API reads and writes it.';
comment on table public.team_rule_exceptions is
  'A team the organiser accepted as it is, per kind of team rule, for one roster and one rule (0304, ruling 1220). Only the API reads and writes it.';

alter table public.team_member_ratings enable row level security;
alter table public.team_rule_exceptions enable row level security;

revoke insert, update, delete on table public.team_member_ratings, public.team_rule_exceptions
  from anon, authenticated, public;

drop function if exists public.replace_team_members(uuid, integer, jsonb);

create or replace function public.replace_team_members(
  p_team_id  uuid,
  p_size     integer,
  p_members  jsonb,
  p_ratings  jsonb default '[]'::jsonb,
  p_accepts  jsonb default '[]'::jsonb
)
returns void
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_tournament uuid;
  v_event      uuid;
  v_person     uuid;
  v_position   integer;
  v_reserves   integer;
  v_team       uuid;
  v_team_name  text;
  v_kept       uuid[];
begin
  select tm.tournament_id, t.event_id
    into v_tournament, v_event
    from public.teams tm
    join public.tournaments t on t.id = tm.tournament_id
   where tm.id = p_team_id
     for update of tm;
  if not found then
    raise exception using errcode = '23514',
      message = 'team_not_found: the team no longer exists',
      detail = jsonb_build_object('teamId', p_team_id)::text;
  end if;

  select m.person_id into v_person
    from jsonb_to_recordset(p_members) as m(person_id uuid)
   where not exists (select 1 from public.persons p where p.id = m.person_id)
   order by m.person_id
   limit 1;
  if found then
    raise exception using errcode = '23514',
      message = 'team_member_gone: a named Person no longer exists',
      detail = jsonb_build_object('personId', v_person)::text;
  end if;

  select m.person_id into v_person
    from jsonb_to_recordset(p_members) as m(person_id uuid)
    join public.persons p on p.id = m.person_id
   where p.event_id <> v_event
   order by m.person_id
   limit 1;
  if found then
    raise exception using errcode = '23514',
      message = 'team_member_of_event: a named Person is of another Event',
      detail = jsonb_build_object('personId', v_person)::text;
  end if;

  select m.position, m.person_id into v_position, v_person
    from jsonb_to_recordset(p_members) as m(person_id uuid, position integer)
   where m.position > p_size
   order by m.position
   limit 1;
  if found then
    raise exception using errcode = '23514',
      message = 'team_seat_above_size: a Slot number is above the size',
      detail = jsonb_build_object('position', v_position, 'personId', v_person, 'size', p_size)::text;
  end if;

  select count(*)::integer into v_reserves
    from jsonb_to_recordset(p_members) as m(position integer)
   where m.position is null;
  if p_size + v_reserves > 10 then
    raise exception using errcode = '23514',
      message = 'team_members_cap: the Slots and Reserves are more than 10',
      detail = jsonb_build_object('size', p_size, 'reserves', v_reserves)::text;
  end if;

  select s.person_id, s.team_id, tm.name into v_person, v_team, v_team_name
    from public.team_slots s
    join public.teams tm on tm.id = s.team_id
   where s.tournament_id = v_tournament
     and s.team_id <> p_team_id
     and s.retired_at is null
     and s.person_id in (select m.person_id
                           from jsonb_to_recordset(p_members) as m(person_id uuid))
   order by s.person_id
   limit 1;
  if found then
    raise exception using errcode = '23514',
      message = 'team_member_elsewhere: a named Person is on another team of the Tournament',
      detail = jsonb_build_object('personId', v_person, 'teamId', v_team,
                                  'teamName', v_team_name)::text;
  end if;

  -- A hit that names one of them waits at its commit (THE RACES).
  perform 1
     from public.team_slots s
    where s.team_id = p_team_id
      and s.retired_at is null
    order by s.id
      for update;

  v_kept := array(
    select s.id
      from public.team_slots s
      join jsonb_to_recordset(p_members) as m(person_id uuid, position integer)
        on m.person_id = s.person_id
       and m.position is not distinct from s.position
     where s.team_id = p_team_id
       and s.retired_at is null);

  update public.team_slots s
     set retired_at = now(),
         is_captain = false
   where s.team_id = p_team_id
     and s.retired_at is null
     and s.id <> all (v_kept)
     and (public.team_slot_is_referenced(s.id)
          or exists (select 1
                       from public.matches b
                      where p_team_id in (b.red_team_id, b.blue_team_id)
                        and (b.status in ('completed', 'running', 'paused')
                             or b.started_at is not null
                             or b.scheduled_at <= now())));

  -- Every row neither kept nor just retired. No reference is asked again (THE RACES).
  delete from public.team_slots s
   where s.team_id = p_team_id
     and s.retired_at is null
     and s.id <> all (v_kept);

  update public.teams
     set size = p_size,
         updated_at = now()
   where id = p_team_id;

  -- The live rows are the kept ones now. Off, then on: the index is checked row by row.
  update public.team_slots s
     set is_captain = false
   where s.team_id = p_team_id
     and s.retired_at is null
     and s.is_captain;
  update public.team_slots s
     set is_captain = true
    from jsonb_to_recordset(p_members) as m(person_id uuid, is_captain boolean)
   where s.team_id = p_team_id
     and s.retired_at is null
     and s.person_id = m.person_id
     and m.is_captain;

  -- In person_id order: two saves naming the same Persons meet on the first key (0291, THE RACES).
  insert into public.team_slots (team_id, tournament_id, position, person_id, is_captain)
  select p_team_id, v_tournament, m.position, m.person_id, coalesce(m.is_captain, false)
    from jsonb_to_recordset(p_members) as m(person_id uuid, position integer, is_captain boolean)
   where not exists (select 1
                       from public.team_slots s
                      where s.id = any (v_kept)
                        and s.person_id = m.person_id
                        and s.position is not distinct from m.position)
   order by m.person_id;

  -- A member who left loses her rating (0304, THE WRITE a). No member has a null Person:
  -- `team_member_gone` refused it above, so `not in` sees no null.
  delete from public.team_member_ratings r
   where r.team_id = p_team_id
     and r.person_id not in (select m.person_id
                               from jsonb_to_recordset(p_members) as m(person_id uuid));

  -- The rating of the day she was named: a row of the weapon sent stays as it is; a row of another
  -- weapon is replaced (THE WRITE b).
  insert into public.team_member_ratings (team_id, person_id, weapon, rating)
  select p_team_id, x.person_id, x.weapon, x.rating
    from jsonb_to_recordset(p_ratings) as x(person_id uuid, weapon text, rating numeric)
   where x.person_id in (select m.person_id
                           from jsonb_to_recordset(p_members) as m(person_id uuid))
  on conflict (team_id, person_id) do update
     set weapon = excluded.weapon,
         rating = excluded.rating,
         rated_at = now()
   where team_member_ratings.weapon is distinct from excluded.weapon;

  -- THE WRITE c.
  insert into public.team_rule_exceptions
         (team_id, kind, status, roster_key, rule_key, accepted_by_user_id)
  select p_team_id, a.kind, a.status, a.roster_key, a.rule_key, a.accepted_by_user_id
    from jsonb_to_recordset(p_accepts)
         as a(kind text, status text, roster_key text, rule_key text, accepted_by_user_id uuid)
  on conflict (team_id, kind) do update
     set status = excluded.status,
         roster_key = excluded.roster_key,
         rule_key = excluded.rule_key,
         accepted_by_user_id = excluded.accepted_by_user_id,
         accepted_at = now();
end;
$$;

comment on function public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb) is
  'Replaces a team''s live members and its size in one call, or refuses with a named reason (0291). Keeps unchanged rows and retires those with history (0298). Stores the ratings frozen for its new members and the acceptances sent with it (0304).';

create or replace function public.refresh_team_member_ratings(
  p_tournament_id uuid,
  p_ratings       jsonb
)
returns integer
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_written integer;
begin
  -- A save of one of these teams holds its row FOR UPDATE (0298): one waits for the other. In id
  -- order, so two refreshes never deadlock (THE RACES).
  perform 1
     from public.teams tm
    where tm.tournament_id = p_tournament_id
    order by tm.id
      for share of tm;

  -- A new statement: under READ COMMITTED it reads the rows a save committed while the lock
  -- waited. A member who left, or a team of another Tournament, gets no row. In key order: two
  -- refreshes at once meet on the first key.
  insert into public.team_member_ratings (team_id, person_id, weapon, rating)
  select x.team_id, x.person_id, x.weapon, x.rating
    from jsonb_to_recordset(p_ratings)
         as x(team_id uuid, person_id uuid, weapon text, rating numeric)
    join public.teams tm
      on tm.id = x.team_id
     and tm.tournament_id = p_tournament_id
   where exists (select 1
                   from public.team_slots s
                  where s.team_id = x.team_id
                    and s.person_id = x.person_id
                    and s.retired_at is null)
   order by x.team_id, x.person_id
  on conflict (team_id, person_id) do update
     set weapon = excluded.weapon,
         rating = excluded.rating,
         rated_at = now();
  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

comment on function public.refresh_team_member_ratings(uuid, jsonb) is
  'Writes the ratings read again for a team Tournament, only for members still on their team, and answers how many (0304, "Refresh ratings").';

-- 0298's body, after a lock on her teams, then the Person's frozen ratings go with her seats (THE
-- FORCE DELETE).
create or replace function public.release_person_team_rows(p_person_id uuid)
returns void
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
begin
  -- Her teams first, in id order, as the roster write and the refresh lock them: a refresh waits,
  -- then reads her seats gone (THE RACES).
  perform 1
     from public.teams tm
    where tm.id in (select s.team_id
                      from public.team_slots s
                     where s.person_id = p_person_id)
    order by tm.id
      for update of tm;

  -- The only lock a writer that names one of them waits on (THE RACES).
  perform 1
     from public.team_slots s
    where s.person_id = p_person_id
    order by s.id
      for update;

  update public.team_slots s
     set person_id  = null,
         is_captain = false,
         retired_at = coalesce(s.retired_at, now())
   where s.person_id = p_person_id
     and public.team_slot_is_referenced(s.id);

  -- The rows that still name the Person: those nothing names.
  delete from public.team_slots
   where person_id = p_person_id;

  -- She is on no team now: no rating row may name her (THE FORCE DELETE).
  delete from public.team_member_ratings
   where person_id = p_person_id;
end;
$$;

comment on function public.release_person_team_rows(uuid) is
  'Takes a Person off every team: a row a hit, a card, a protest or a line-up names stays with no Person, the others go (0298). Her frozen ratings go too (0304).';

revoke all on function public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb)
  from public;
revoke all on function public.refresh_team_member_ratings(uuid, jsonb)
  from public;
revoke all on function public.release_person_team_rows(uuid)
  from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb)
  from anon, authenticated;
revoke execute on function public.refresh_team_member_ratings(uuid, jsonb)
  from anon, authenticated;
revoke execute on function public.release_person_team_rows(uuid)
  from anon, authenticated;

grant execute on function public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb)
  to service_role;
grant execute on function public.refresh_team_member_ratings(uuid, jsonb)
  to service_role;
grant execute on function public.release_person_team_rows(uuid)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
declare
  wrong text;
begin
  -- The new column, and each check by its exact text.
  select coalesce(
           (select format_type(a.atttypid, a.atttypmod) || ' not null ' || a.attnotnull::text
                   || ' default ' || coalesce(pg_get_expr(d.adbin, d.adrelid), 'none')
              from pg_attribute a
              left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
             where a.attrelid = 'public.tournaments'::regclass
               and a.attname = 'team_rules' and not a.attisdropped),
           'missing') into wrong;
  if wrong <> 'jsonb not null true default ''[]''::jsonb' then
    raise exception '0304: tournaments.team_rules is not as written: %', wrong;
  end if;

  select string_agg(r.name || ' is ' || coalesce(
           (select pg_get_constraintdef(c.oid) from pg_constraint c
             where c.conrelid = r.tbl::regclass and c.conname = r.name),
           'missing'), '; ') into wrong
    from (values
      ('public.tournaments', 'tournaments_team_rules_is_list',
       'CHECK ((jsonb_typeof(team_rules) = ''array''::text))'),
      ('public.team_member_ratings', 'team_member_ratings_rating_not_negative',
       'CHECK (((rating IS NULL) OR (rating >= (0)::numeric)))'),
      ('public.team_member_ratings', 'team_member_ratings_team_id_fkey',
       'FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE'),
      ('public.team_member_ratings', 'team_member_ratings_person_id_fkey',
       'FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE CASCADE'),
      ('public.team_rule_exceptions', 'team_rule_exceptions_team_id_fkey',
       'FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE'),
      ('public.team_rule_exceptions', 'team_rule_exceptions_kind_known',
       'CHECK ((kind = ANY (ARRAY[''size''::text, ''reserves''::text, ''club_same''::text, ''club_mixed''::text, ''member_rating''::text, ''team_rating_total''::text])))'),
      ('public.team_rule_exceptions', 'team_rule_exceptions_status_known',
       'CHECK ((status = ANY (ARRAY[''breaks''::text, ''missing''::text])))')
    ) as r(tbl, name, def)
   where (select pg_get_constraintdef(c.oid) from pg_constraint c
           where c.conrelid = r.tbl::regclass and c.conname = r.name)
         is distinct from r.def;
  if wrong is not null then
    raise exception '0304: a constraint is not as written: %', wrong;
  end if;

  -- The index text is built, not written: `db:review` would read a quoted one as a statement.
  select string_agg(r.name || ' is ' || coalesce(
           pg_get_indexdef(to_regclass('public.' || r.name)), 'missing'), '; ') into wrong
    from (values
      ('team_member_ratings_pkey', 'UNIQUE INDEX', 'team_member_ratings', '(id)'),
      ('team_member_ratings_one_per_member', 'UNIQUE INDEX', 'team_member_ratings',
       '(team_id, person_id)'),
      ('team_member_ratings_person_id_idx', 'INDEX', 'team_member_ratings', '(person_id)'),
      ('team_rule_exceptions_pkey', 'UNIQUE INDEX', 'team_rule_exceptions', '(id)'),
      ('team_rule_exceptions_one_per_kind', 'UNIQUE INDEX', 'team_rule_exceptions',
       '(team_id, kind)')
    ) as r(name, kind, tbl, def)
   where pg_get_indexdef(to_regclass('public.' || r.name)) is distinct from
         'CREATE ' || r.kind || ' ' || r.name || ' ON public.' || r.tbl || ' USING btree ' || r.def;
  if wrong is not null then
    raise exception '0304: an index is not as written: %', wrong;
  end if;

  -- Closed: RLS on, no rule, no web write, no publication.
  select string_agg(t.name, ', ') into wrong
    from (values ('team_member_ratings'), ('team_rule_exceptions')) as t(name)
   where not exists (select 1 from pg_class c
                      where c.oid = ('public.' || t.name)::regclass and c.relrowsecurity)
      or exists (select 1 from pg_policy p where p.polrelid = ('public.' || t.name)::regclass)
      or exists (select 1
                   from (values ('anon'), ('authenticated')) as r(role),
                        (values ('INSERT'), ('UPDATE'), ('DELETE')) as w(verb)
                  where has_table_privilege(r.role, 'public.' || t.name, w.verb))
      or exists (select 1 from pg_publication_tables pt
                  where pt.pubname = 'supabase_realtime' and pt.schemaname = 'public'
                    and pt.tablename = t.name);
  if wrong is not null then
    raise exception '0304: a table is not closed (RLS off, a rule, a web write or published): %', wrong;
  end if;

  select string_agg(f.signature, '; ') into wrong
    from (values
      ('public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb)'),
      ('public.refresh_team_member_ratings(uuid, jsonb)'),
      ('public.release_person_team_rows(uuid)')
    ) as f(signature)
   where not exists (select 1 from pg_proc p
                      where p.oid = to_regprocedure(f.signature)
                        and p.provolatile = 'v'
                        and not p.prosecdef
                        and p.proconfig = array['search_path=public, pg_catalog']
                        and not has_function_privilege('anon', p.oid, 'execute')
                        and not has_function_privilege('authenticated', p.oid, 'execute')
                        and has_function_privilege('service_role', p.oid, 'execute'));
  if wrong is not null then
    raise exception '0304: a function is missing, has the wrong volatility, is not SECURITY INVOKER, has no pinned search_path, or is open to a web role: %', wrong;
  end if;
  select string_agg(n.name, ', ') into wrong
    from (values ('replace_team_members'), ('refresh_team_member_ratings'),
                 ('release_person_team_rows')) as n(name)
   where (select count(*) from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname = n.name) <> 1;
  if wrong is not null then
    raise exception '0304: a function has more than one signature: %', wrong;
  end if;
  if to_regprocedure('public.replace_team_members(uuid, integer, jsonb)') is not null then
    raise exception '0304: the roster write of three parameters is still there';
  end if;
end
$$;

notify pgrst, 'reload schema';
