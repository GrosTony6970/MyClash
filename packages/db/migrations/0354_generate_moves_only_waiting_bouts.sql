-- 0354: Generate moves only bouts that still wait to be fought.
--
-- THE DEFECT. `programme_place_bouts` (0231) gives a time and a Lice to every bout it is given,
-- whatever its status. Its sister `programme_retime_bouts` moves a bout still `scheduled` only. So
-- a Generate on the second day of an Event gave the first day's finished bouts new times and
-- pistes, and could move a bout being fought to another piste. ADR-020: Generate never moves a bout
-- that has started.
--
-- WHAT CHANGES. The function asks the status itself, as its sister does. The API no longer sends a
-- bout that has started; the condition here is for a bout that starts between the API's read and
-- this write: it keeps its place, and the count says it did not move. The other bouts of that write
-- were laid as if it had moved, so one of them can overlap it; the board shows the overlap, and the
-- next Generate lays around it.
--
-- Security posture unchanged from 0231 and written again: SECURITY INVOKER, search_path pinned,
-- EXECUTE for the service role only.

create or replace function public.programme_place_bouts(p_rows jsonb)
returns integer
language sql
volatile
set search_path = public, pg_catalog
as $$
  with moved as (
    update public.matches m
      set scheduled_at = r.scheduled_at,
          lice_id = r.lice_id,
          planned_duration_override_minutes = null
      from jsonb_to_recordset(p_rows) as r(id uuid, scheduled_at timestamptz, lice_id uuid)
      where m.id = r.id
        and m.status = 'scheduled'
      returning 1
  )
  select count(*)::integer from moved;
$$;

comment on function public.programme_place_bouts(jsonb) is
  'Generate: each bout {id, scheduled_at, lice_id} still waiting to be fought takes its time and its Lice and loses its typed duration override. Updates only; answers how many bouts moved.';

revoke execute on function public.programme_place_bouts(jsonb) from public, anon, authenticated;
grant execute on function public.programme_place_bouts(jsonb) to service_role;

NOTIFY pgrst, 'reload schema';
