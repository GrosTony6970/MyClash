-- 0357: every change of the day's plan can be undone (rulings 1860-1863).
--
-- THE NEED. Alice drops bout C at 10:00, and bouts A and B move down to make room. Ctrl+Z sent C back
-- alone, onto the time that B now holds, and was refused. Alice drags a whole Pool: Ctrl+Z undid the step
-- before it. The browser remembered what it thought it had changed; the server knows.
--
-- WHAT CHANGES.
--   - `schedule_changes`: one row per change of the plan, by the person who made it. `bars` and `bouts`
--     hold only the rows that differ, each `{id, from, to}`; `from` or `to` is null for a bar that was
--     not there. Requests of one `gesture` (the break window sends three) make one row.
--   - `apply_schedule_change(change, event, user, redo)` puts one change back, or does it again, whole:
--       done     with the bouts that stayed because they have started (`kept`);
--       changed  somebody changed one of its rows since: nothing is written, its rows are named;
--       gone     a bout, a piste, a Tournament or a Workshop of it is no longer there: nothing is written.
--     `changed` and `gone` take the change off the list: it can never be put back. But a change that
--     `changed` because this person made a newer one stays: a page left open in a second tab pressed it.
--     Null: no such change of this person, or it is undone already.
--
-- THE RACES, named. Two presses of Undo: the second waits on the change's row, then finds it undone. A
-- bar or a bout moved at the same moment: its row is locked before it is compared, so it is seen, or it
-- waits. A bout that starts at the same moment: its status is read under that lock. A programme saved at
-- the same moment: both take the Event's row first (0356).
--
-- The piste check (planned lengths) is the API's, as for every placement: it runs before this.
--
-- Security posture: RLS on with no rule, and no write grant: closed to the web roles. The function has invoker
-- rights, search_path pinned, EXECUTE for the service role alone.

create table public.schedule_changes (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.events (id) on delete cascade,
  user_id    uuid not null,
  kind       text not null,
  gesture    uuid,
  bars       jsonb not null default '[]'::jsonb check (jsonb_typeof(bars) = 'array'),
  bouts      jsonb not null default '[]'::jsonb check (jsonb_typeof(bouts) = 'array'),
  created_at timestamptz not null default now(),
  undone_at  timestamptz
);

comment on table public.schedule_changes is
  'The changes one person made to the plan of an Event, for Undo and Redo. Kept 24 hours (0357).';

create index schedule_changes_event_user_idx
  on public.schedule_changes (event_id, user_id, created_at desc);

alter table public.schedule_changes enable row level security;
revoke insert, update, delete on table public.schedule_changes from anon, authenticated, public;

create function public.apply_schedule_change(
  p_change uuid,
  p_event uuid,
  p_user uuid,
  p_redo boolean
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  change record;
  -- The side of each row the plan must be on now, and the side it goes to.
  here text := case when p_redo then 'from' else 'to' end;
  there text := case when p_redo then 'to' else 'from' end;
  bar_ids uuid[];
  bout_ids uuid[];
  other_bars uuid[];
  other_bouts uuid[];
  kept uuid[];
begin
  select * into change from public.schedule_changes
   where id = p_change and event_id = p_event and user_id = p_user
     and (undone_at is not null) = p_redo
     for update;
  if not found then
    return null;
  end if;

  perform 1 from public.events where id = p_event for no key update;
  select coalesce(array_agg((x ->> 'id')::uuid), '{}') into bar_ids
    from jsonb_array_elements(change.bars) as x;
  select coalesce(array_agg((x ->> 'id')::uuid), '{}') into bout_ids
    from jsonb_array_elements(change.bouts) as x;
  perform 1 from public.event_programme_blocks where id = any (bar_ids) order by id for update;
  perform 1 from public.matches where id = any (bout_ids) order by id for update;

  if exists (
       select 1 from unnest(bout_ids) as b(id)
        where not exists (select 1 from public.matches m where m.id = b.id)
     )
     or exists (
       select 1 from jsonb_array_elements(change.bouts) as x
        where x -> there ->> 'lice_id' is not null
          and not exists (
            select 1 from public.lices l where l.id = (x -> there ->> 'lice_id')::uuid)
     )
     or exists (
       select 1 from jsonb_array_elements(change.bars) as x
        where x -> there ->> 'competition_id' is not null
          and not exists (
            select 1 from public.tournaments t where t.id = (x -> there ->> 'competition_id')::uuid)
     )
     or exists (
       select 1 from jsonb_array_elements(change.bars) as x
        where x -> there ->> 'workshop_id' is not null
          and not exists (
            select 1 from public.workshops w where w.id = (x -> there ->> 'workshop_id')::uuid)
     ) then
    delete from public.schedule_changes where id = p_change;
    return jsonb_build_object('answer', 'gone');
  end if;

  -- Each recorded row is read through its table's own types, then compared on the columns it names.
  select coalesce(array_agg((x ->> 'id')::uuid), '{}') into other_bars
    from jsonb_array_elements(change.bars) as x
    left join public.event_programme_blocks b
      on b.id = (x ->> 'id')::uuid and b.event_id = p_event
   where case when jsonb_typeof(x -> here) = 'null' then b.id is not null
         else b.id is null or not (
           to_jsonb(b) @> (
             select jsonb_object_agg(typed.key, typed.value)
               from jsonb_each(to_jsonb(
                 jsonb_populate_record(null::public.event_programme_blocks, x -> here))) as typed
              where (x -> here) ? typed.key))
         end;
  -- A bout that has started keeps its place, so nobody asks where it is.
  select coalesce(array_agg(m.id), '{}') into other_bouts
    from jsonb_array_elements(change.bouts) as x
    join public.matches m on m.id = (x ->> 'id')::uuid
   where m.status not in ('running', 'paused', 'completed')
     and not (
       to_jsonb(m) @> (
         select jsonb_object_agg(typed.key, typed.value)
           from jsonb_each(to_jsonb(
             jsonb_populate_record(null::public.matches, x -> here))) as typed
          where (x -> here) ? typed.key));
  if cardinality(other_bars) + cardinality(other_bouts) > 0 then
    delete from public.schedule_changes
     where id = p_change
       and (p_redo or not exists (
         select 1 from public.schedule_changes newer
          where newer.event_id = p_event and newer.user_id = p_user and newer.undone_at is null
            and newer.created_at > change.created_at));
    return jsonb_build_object('answer', 'changed', 'bars', other_bars, 'bouts', other_bouts);
  end if;

  delete from public.event_programme_blocks b
   using jsonb_array_elements(change.bars) as x
   where b.id = (x ->> 'id')::uuid and b.event_id = p_event
     and jsonb_typeof(x -> there) = 'null';
  insert into public.event_programme_blocks as b (
           id, event_id, day_index, sort_order, block_type, label, name_kind, competition_id,
           competition_phase, competition_round, workshop_id, lice_count, start_time, end_time,
           color_hex, generated_at)
  select (x ->> 'id')::uuid, p_event, r.day_index, r.sort_order, r.block_type, r.label, r.name_kind,
         r.competition_id, r.competition_phase, r.competition_round, r.workshop_id, r.lice_count,
         r.start_time, r.end_time, r.color_hex, r.generated_at
    from jsonb_array_elements(change.bars) as x
   cross join lateral jsonb_populate_record(null::public.event_programme_blocks, x -> there) as r
   where jsonb_typeof(x -> there) = 'object'
  on conflict (id) do update
     set day_index = excluded.day_index,
         sort_order = excluded.sort_order,
         block_type = excluded.block_type,
         label = excluded.label,
         name_kind = excluded.name_kind,
         competition_id = excluded.competition_id,
         competition_phase = excluded.competition_phase,
         competition_round = excluded.competition_round,
         workshop_id = excluded.workshop_id,
         lice_count = excluded.lice_count,
         start_time = excluded.start_time,
         end_time = excluded.end_time,
         color_hex = excluded.color_hex,
         generated_at = excluded.generated_at
   where b.event_id = p_event;

  update public.matches m
     set lice_id = r.lice_id,
         scheduled_at = r.scheduled_at,
         planned_duration_override_minutes = r.planned_duration_override_minutes,
         pinned = r.pinned
    from jsonb_array_elements(change.bouts) as x
   cross join lateral jsonb_populate_record(null::public.matches, x -> there) as r
   where m.id = (x ->> 'id')::uuid
     and m.status not in ('running', 'paused', 'completed');

  select coalesce(array_agg(m.id order by m.scheduled_at, m.id), '{}') into kept
    from public.matches m
   where m.id = any (bout_ids) and m.status in ('running', 'paused', 'completed');
  update public.schedule_changes
     set undone_at = case when p_redo then null else clock_timestamp() end
   where id = p_change;
  return jsonb_build_object('answer', 'done', 'kept', kept);
end;
$$;

comment on function public.apply_schedule_change(uuid, uuid, uuid, boolean) is
  'Undoes one recorded change of the plan, or does it again, whole: done with the started bouts it left (kept), changed or gone with nothing written, null when there is no such change (0357).';

revoke execute on function public.apply_schedule_change(uuid, uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.apply_schedule_change(uuid, uuid, uuid, boolean) to service_role;

notify pgrst, 'reload schema';
