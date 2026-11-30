-- 0293: a data-quality scan that a budget stopped says so (ruling 1174).
--
-- The AI data-quality scan ranks its candidates one paid call at a time on the platform key. When
-- a budget refused the next call (the platform key's own, or the platform's monthly budget, which
-- the organisations' spend can fill, rulings 1167 and 1171), the scan threw out of its loop: the
-- rankings it had already paid for were never saved, and the scan read "failed".
--
-- Now the scan saves the rankings it has, then ends as `budget_reached`: "stopped: budget reached"
-- on the screen. This widens the status CHECK of `ai_data_quality_scans` (inline in 0030, so its
-- name is `ai_data_quality_scans_status_check`; it is dropped by that name before it is added, so
-- the file can run again). No new table, function, index, grant or read rule. Check 26 of the RLS
-- probe proves the CHECK takes `budget_reached`, refuses any other new value, and is the only one.

alter table public.ai_data_quality_scans drop constraint if exists ai_data_quality_scans_status_check;
alter table public.ai_data_quality_scans add constraint ai_data_quality_scans_status_check
  check (status in ('running', 'completed', 'failed', 'budget_reached'));
