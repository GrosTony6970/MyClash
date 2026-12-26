-- 0356: a programme saved over what somebody else changed is refused (ruling 1859).
--
-- THE NEED. Two organisers have the planner open. One adds Lunch and moves the Finals. The other
-- presses "Save programme" on the list they read this morning: Lunch was deleted, the Finals went
-- back, and nobody was told. The save took the whole list, and compared it with nothing.
--
-- WHAT CHANGES. `save_programme(event, seen, bars)` replaces the two writes of the API (an upsert, then
-- a delete): in one transaction it compares the bars of the Event with `seen`, the ones the planner read
-- them as, and answers 'changed' with nothing written when they differ; else it writes `bars`, drops
-- the others and answers 'saved'.
--
-- THE RACES, named. Two saves at once: the second waits on the Event's row, then reads the bars of the
-- first, and answers 'changed'. A bar moved, renamed or deleted at the same moment: its row is locked
-- before the comparison, so it is seen, or it waits. A bar added at the same moment is not in `seen`,
-- and only bars of `seen` are dropped: it stays.
--
-- Security posture: invoker rights, search_path pinned, EXECUTE for the service role alone. A bar of
-- another Event is never written, whatever id it is sent under.

create or replace function public.save_programme(p_event uuid, p_seen jsonb, p_bars jsonb)
returns text
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
begin
  perform 1 from public.events where id = p_event for no key update;
  if not found then
    raise exception 'event % not found', p_event using errcode = 'P0002';
  end if;
  perform 1 from public.event_programme_blocks where event_id = p_event order by id for update;

  if exists (
    with stored as (
      select id, day_index, sort_order, block_type, label, name_kind, competition_id, competition_phase,
           competition_round, workshop_id, lice_count, start_time, end_time, color_hex
        from public.event_programme_blocks where event_id = p_event
    ), seen as (
      select id, day_index, sort_order, block_type, label, name_kind, competition_id, competition_phase,
           competition_round, workshop_id, lice_count, start_time, end_time, color_hex
        from jsonb_to_recordset(p_seen) as s(
           id uuid, day_index integer, sort_order integer, block_type text, label text, name_kind text,
           competition_id uuid, competition_phase text, competition_round smallint, workshop_id uuid,
           lice_count integer, start_time time, end_time time, color_hex text)
    )
    (select * from stored except select * from seen)
    union all
    (select * from seen except select * from stored)
  ) then
    return 'changed';
  end if;

  delete from public.event_programme_blocks b
   where b.event_id = p_event
     and b.id in (select s.id from jsonb_to_recordset(p_seen) as s(id uuid))
     and b.id not in (select r.id from jsonb_to_recordset(p_bars) as r(id uuid));

  insert into public.event_programme_blocks as b (
           id, event_id, day_index, sort_order, block_type, label, name_kind, competition_id, competition_phase,
           competition_round, workshop_id, lice_count, start_time, end_time, color_hex)
  select id, p_event, day_index, sort_order, block_type, label, name_kind, competition_id, competition_phase,
           competition_round, workshop_id, lice_count, start_time, end_time, color_hex
    from jsonb_to_recordset(p_bars) as r(
           id uuid, day_index integer, sort_order integer, block_type text, label text, name_kind text,
           competition_id uuid, competition_phase text, competition_round smallint, workshop_id uuid,
           lice_count integer, start_time time, end_time time, color_hex text)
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
         color_hex = excluded.color_hex
   where b.event_id = p_event;
  return 'saved';
end;
$$;

comment on function public.save_programme(uuid, jsonb, jsonb) is
  'The planner''s save: replaces the bars of an Event when they are still the ones it read (p_seen): saved, or changed with nothing written (0356).';

revoke execute on function public.save_programme(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_programme(uuid, jsonb, jsonb) to service_role;

notify pgrst, 'reload schema';
