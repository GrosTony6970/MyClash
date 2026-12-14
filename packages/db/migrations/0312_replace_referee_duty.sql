-- 0312: one function replaces the referee of a duty and stores what it did (Tournament wizard track,
-- S2 part 1, "referees without names"; decisions 37, 39 and 43 of 2026-12-13).
--
-- Paul wins his quarter-final and now fights in semi-final 1, which he referees. The worker takes him
-- off and puts Maya in. Paul, Maya and Marie, the organiser, must be told. If the worker stopped
-- between the swap and the messages, the next check would find no clash any more and nobody would
-- ever know: so the swap and the record of it are one transaction, and the messages read the record.
--
-- WHAT CHANGES.
--   1. `referee_duty_changes`: what a check did to one duty, and whether it was told. Ids only, no
--      Person's name. `outcome`: `replaced`; `empty`, when nobody was free; `started`, when the duty
--      was under way and nobody was taken off (the worker writes that row itself). One row per duty
--      and outcome, so a started duty a retry finds again is stored, and told, once. The function
--      stores the duty's Tournament with a swap: its referee is told nothing of a draft's. The
--      worker deletes a row a day after it was told.
--   2. `replace_referee_duty`: takes the rows of one duty off and puts the same scopes and roles on
--      the new person, with the OLD rows' `status`: a duty of a locked plan stays locked. The new
--      rows are automatic (`auto_assigned`) and carry no confirmed reason. With no person, the rows
--      go and the place stays empty. It answers:
--        `done`;
--        `gone`: a row of the duty is no longer there for this Event (an organiser changed it);
--        `stale`: the person's duties are not those she was judged with: judge again.
--
-- THE RACE. Two swaps at once could give one referee two duties at one time, each judged before the
-- other landed. The function takes a transaction lock on the Event's duties first, so the second
-- swap waits, then reads the first one's row and answers `stale`. Under READ COMMITTED each
-- statement after the lock reads what the first one committed. Named, not fixed, as ADR-016 says:
-- the doors of the app do not take this lock, so one of them can still write a duty between this
-- check and this commit.
--
-- WHAT DOES NOT CHANGE. `referee_assignments` and its rules; no other writer of it.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- One new table, RLS on and NO rule: closed, on purpose (hard rule 4); its writes are revoked from
-- both web roles and PUBLIC here, as 0311 does. No publication. The function is SECURITY INVOKER,
-- search_path pinned, closed to the web roles by name (0184), granted to the service role.

create table if not exists public.referee_duty_changes (
  id                uuid primary key default gen_random_uuid(),
  event_id          uuid not null references public.events (id) on delete cascade,
  tournament_id     uuid,
  leaving_person_id uuid not null,
  taking_person_id  uuid,
  outcome           text not null,
  cause             text not null,
  unit_name         text not null,
  first_row_id      uuid not null,
  new_row_ids       uuid[] not null default '{}',
  was_locked        boolean not null,
  created_at        timestamptz not null default now(),
  told_at           timestamptz,
  constraint referee_duty_changes_outcome_known check (outcome in ('replaced', 'empty', 'started')),
  constraint referee_duty_changes_cause_known check (cause in ('fights-in-it', 'fights-then')),
  constraint referee_duty_changes_one_per_duty unique (first_row_id, outcome)
);

create index if not exists referee_duty_changes_event_id_idx
  on public.referee_duty_changes (event_id);

comment on table public.referee_duty_changes is
  'What the check of a new name did to a referee duty, until a day after it was told (0312). Only the API reads and writes it.';
comment on column public.referee_duty_changes.first_row_id is
  'The first referee_assignments row of the duty when it was judged. It is gone once the duty is replaced.';
comment on column public.referee_duty_changes.tournament_id is
  'The Tournament of the duty that was replaced or left empty; null for a started one, whose referee keeps it.';
comment on column public.referee_duty_changes.was_locked is
  'Whether the duty was confirmed: only then had its referee been told of it.';

alter table public.referee_duty_changes enable row level security;

revoke insert, update, delete on table public.referee_duty_changes
  from anon, authenticated, public;

create or replace function public.replace_referee_duty(
  p_event_id     uuid,
  p_row_ids      uuid[],
  p_person_id    uuid,
  p_seen_row_ids uuid[],
  p_cause        text,
  p_unit_name    text
)
returns text
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_leaving    uuid;
  v_found      integer;
  v_locked     boolean;
  v_tournament uuid;
  v_new        uuid[] := '{}';
begin
  perform pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id::text, 0));

  perform 1
    from public.referee_assignments r
   where r.id = any (p_row_ids)
     and r.event_id = p_event_id
     for update;

  select count(*), min(r.person_id::text)::uuid, bool_or(r.status = 'confirmed')
    into v_found, v_leaving, v_locked
    from public.referee_assignments r
   where r.id = any (p_row_ids)
     and r.event_id = p_event_id;
  if v_found = 0 or v_found <> cardinality(p_row_ids) then
    return 'gone';
  end if;

  if p_person_id is not null and (
    select coalesce(array_agg(r.id order by r.id), '{}')
      from public.referee_assignments r
     where r.event_id = p_event_id
       and r.person_id = p_person_id
       and r.scope_type in ('pool', 'match')
  ) is distinct from (
    select coalesce(array_agg(seen.id order by seen.id), '{}')
      from unnest(p_seen_row_ids) as seen(id)
  ) then
    return 'stale';
  end if;

  select ph.tournament_id into v_tournament
    from public.referee_assignments r
    left join public.pools po on po.id = r.pool_id
    left join public.matches m on m.id = r.match_id
    join public.phases ph on ph.id = coalesce(po.phase_id, m.phase_id)
   where r.id = p_row_ids[1];

  if p_person_id is not null then
    with added as (
      insert into public.referee_assignments
        (event_id, person_id, scope_type, pool_id, match_id, role, status, auto_assigned,
         conflicts_jsonb)
      select r.event_id, p_person_id, r.scope_type, r.pool_id, r.match_id, r.role, r.status, true,
             '[]'::jsonb
        from public.referee_assignments r
       where r.id = any (p_row_ids)
      returning id
    )
    select array_agg(added.id) into v_new from added;
  end if;

  delete from public.referee_assignments r
   where r.id = any (p_row_ids);

  insert into public.referee_duty_changes
    (event_id, tournament_id, leaving_person_id, taking_person_id, outcome, cause, unit_name,
     first_row_id, new_row_ids, was_locked)
  values
    (p_event_id, v_tournament, v_leaving, p_person_id,
     case when p_person_id is null then 'empty' else 'replaced' end,
     p_cause, p_unit_name, p_row_ids[1], v_new, v_locked);

  return 'done';
end;
$$;

comment on function public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text) is
  'Replaces the referee of one duty, or leaves the place empty, and stores the change, in one transaction: done, gone or stale (0312).';

revoke all on function public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text)
  from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text)
  from anon, authenticated;

grant execute on function public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (select 1 from pg_class c
                  where c.oid = 'public.referee_duty_changes'::regclass and c.relrowsecurity)
     or exists (select 1 from pg_policy p where p.polrelid = 'public.referee_duty_changes'::regclass)
     or exists (select 1
                  from (values ('anon'), ('authenticated')) as r(role),
                       (values ('INSERT'), ('UPDATE'), ('DELETE')) as w(verb)
                 where has_table_privilege(r.role, 'public.referee_duty_changes', w.verb))
     or exists (select 1 from pg_publication_tables pt
                 where pt.pubname = 'supabase_realtime' and pt.schemaname = 'public'
                   and pt.tablename = 'referee_duty_changes') then
    raise exception '0312: referee_duty_changes is not closed (RLS off, a rule, a web write or published)';
  end if;

  if not exists (
    select 1 from pg_proc p
     where p.oid = to_regprocedure('public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text)')
       and p.provolatile = 'v'
       and not p.prosecdef
       and p.proconfig = array['search_path=public, pg_catalog']
       and not has_function_privilege('anon', p.oid, 'execute')
       and not has_function_privilege('authenticated', p.oid, 'execute')
       and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0312: replace_referee_duty is missing, is not VOLATILE or SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
