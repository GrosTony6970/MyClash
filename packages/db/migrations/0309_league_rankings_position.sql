-- 0309: a League table keeps the ranker's order of tied Fighters (ruling 1376; e2e spec 29).
--
-- Marc runs the "Coupe de Lyon" League. Adèle and Zoé end the season level on every tie-breaker:
-- they share rank 2. The ranker lists Adèle, then Zoé (it breaks the tie by name, then by id), and
-- writes the table. The standings read sorted by rank alone, so the two came back in whatever
-- order Postgres returned them: Zoé above Adèle on one read, Adèle above Zoé on the next.
--
-- WHAT CHANGES.
--   1. `league_rankings.position`: the row's place in its table (one League, one ranking group),
--      1 to n, in the ranker's order. Tied Fighters share a rank, never a position.
--   2. The rows already there get a position from their rank, then their global person id. The
--      next recompute writes the ranker's own order over it (the name comes first there).
--   3. NOT NULL, `league_rankings_position_positive` (position >= 1) and
--      `league_rankings_position_unique` (one position per place in a table).
--   4. `replace_league_rankings` (0190) is redefined with `position` in its insert, its select and
--      its recordset. Same body otherwise, same posture: SECURITY INVOKER, `search_path` pinned to
--      `public, pg_catalog`, EXECUTE for the service role only (the three revoke/grant statements
--      of 0190, written again: see 0184 for why both revokes are needed).
--
-- WHO WRITES IT. The recompute only, through the service role and that function
-- (`computeRankingsFromContributions` sets it, `toRankingPayload` sends it). One owner of the
-- order: the ranker. No web role writes `league_rankings` (0216).
--
-- WHO READS IT. The standings (`fetchStandingsPayload`: the public League page, the League admin's
-- Ranking page, "My leagues" through the public route) sort each table by it. `anon` reads it with
-- the rest of the row through `league_rankings_select` (0015, 0215). RLS does not change: no rule,
-- grant or publication in this file.
--
-- THE RACE (Race 15 of the slice 9 plan). Migrations run while the old API is still up
-- (`infra/scripts/deploy.sh`). The old API's recompute sends no `position`: the function inserts
-- a null, NOT NULL refuses it, and the function's single transaction rolls its delete back, so the
-- table keeps its last rows. That recompute answers 5xx until the new API is up; the next one
-- writes the table. Two recomputes of one League at once already collide on the person key; the
-- position key adds no new case (Race 16).

alter table public.league_rankings
  add column if not exists position integer;

update public.league_rankings r
   set position = n.position
  from (
    select id,
           row_number() over (
             partition by league_id, ranking_group_key
             order by rank, global_person_id
           ) as position
      from public.league_rankings
  ) n
 where r.id = n.id
   and r.position is null;

alter table public.league_rankings
  alter column position set not null,
  drop constraint if exists league_rankings_position_positive,
  add constraint league_rankings_position_positive check (position >= 1),
  drop constraint if exists league_rankings_position_unique,
  add constraint league_rankings_position_unique unique (league_id, ranking_group_key, position);

comment on column public.league_rankings.position is
  'The row''s place in its table (league_id, ranking_group_key), 1 to n, in the ranker''s order; tied Fighters share a rank, never a position (ruling 1376). Written by the recompute only; the standings sort by it.';

create or replace function public.replace_league_rankings(
  p_league_id uuid,
  p_rows      jsonb
)
returns void
language sql
volatile
set search_path = public, pg_catalog
as $$
  delete from public.league_rankings
   where league_id = p_league_id;

  insert into public.league_rankings (
    league_id,
    ranking_group_key,
    global_person_id,
    rank,
    position,
    total_points,
    participation_count,
    medal_count,
    double_hits_total,
    double_hit_average,
    per_tournament
  )
  select
    p_league_id,
    r.ranking_group_key,
    r.global_person_id,
    r.rank,
    r.position,
    r.total_points,
    r.participation_count,
    r.medal_count,
    r.double_hits_total,
    r.double_hit_average,
    r.per_tournament
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as r(
    ranking_group_key   text,
    global_person_id    uuid,
    rank                integer,
    position            integer,
    total_points        integer,
    participation_count integer,
    medal_count         integer,
    double_hits_total   integer,
    double_hit_average  text,
    per_tournament      jsonb
  );
$$;

revoke all on function public.replace_league_rankings(uuid, jsonb) from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a
-- role-specific grant survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.replace_league_rankings(uuid, jsonb)
  from anon, authenticated;

grant execute on function public.replace_league_rankings(uuid, jsonb) to service_role;

-- The proof: it runs on every database, production included, reads the catalog only and writes
-- no row.
do $$
declare
  wrong text;
begin
  -- The column: an integer, not null.
  select coalesce(
           (select format_type(a.atttypid, a.atttypmod) || ' not null ' || a.attnotnull::text
              from pg_attribute a
             where a.attrelid = 'public.league_rankings'::regclass
               and a.attname = 'position' and not a.attisdropped),
           'missing') into wrong;
  if wrong is distinct from 'integer not null true' then
    raise exception '0309: league_rankings.position is not as written: %', wrong;
  end if;

  -- Each constraint once on the table, by its deparsed text (read on a replay).
  select string_agg(r.name || ' is ' || coalesce(
           (select string_agg(pg_get_constraintdef(c.oid), ' | ') from pg_constraint c
             where c.conrelid = 'public.league_rankings'::regclass and c.conname = r.name),
           'missing'), '; ') into wrong
    from (values
      ('league_rankings_position_positive', 'CHECK (("position" >= 1))'),
      ('league_rankings_position_unique', 'UNIQUE (league_id, ranking_group_key, "position")')
    ) as r(name, def)
   where (select string_agg(pg_get_constraintdef(c.oid), ' | ') from pg_constraint c
           where c.conrelid = 'public.league_rankings'::regclass and c.conname = r.name)
         is distinct from r.def;
  if wrong is not null then
    raise exception '0309: a constraint of league_rankings is not as written: %', wrong;
  end if;

  -- The function: inserts the position, and keeps 0190's posture (invoker, pinned search_path,
  -- EXECUTE for the service role only).
  select string_agg(problem, '; ') into wrong
    from (
      select 'body has no r.position' as problem
       where (select p.prosrc from pg_proc p
               where p.oid = 'public.replace_league_rankings(uuid, jsonb)'::regprocedure)
             not like '%r.position%'
      union all
      select 'security definer'
       where (select p.prosecdef from pg_proc p
               where p.oid = 'public.replace_league_rankings(uuid, jsonb)'::regprocedure)
      union all
      select 'search_path is ' || coalesce(array_to_string(p.proconfig, ','), 'unset')
        from pg_proc p
       where p.oid = 'public.replace_league_rankings(uuid, jsonb)'::regprocedure
         and p.proconfig is distinct from array['search_path=public, pg_catalog']
      union all
      select role_name || ' may execute it'
        from unnest(array['anon', 'authenticated']) as role_name
       where has_function_privilege(role_name, 'public.replace_league_rankings(uuid, jsonb)', 'execute')
      union all
      select 'service_role may not execute it'
       where not has_function_privilege('service_role', 'public.replace_league_rankings(uuid, jsonb)', 'execute')
    ) problems;
  if wrong is not null then
    raise exception '0309: replace_league_rankings is not as written: %', wrong;
  end if;
end
$$;

-- PostgREST caches the schema; without this the first read of the new column 400s until it
-- reloads on its own.
notify pgrst, 'reload schema';
