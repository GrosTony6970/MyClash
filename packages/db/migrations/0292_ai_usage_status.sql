-- 0292: every paid AI call records its spend before it runs (rulings 1163, 1164, 1166).
--
-- Before, the API called the AI provider first and wrote the usage row after. A row that failed to
-- write left a call the provider had billed, which no budget saw: the next calls spent past the
-- budget that the organisation, the Fighter or the operator had set.
--
-- WHAT CHANGES. The three usage tables (`ai_usage_log` for organisation keys,
-- `fighter_ai_usage_log` for Fighter keys, `platform_ai_usage_log` for the platform key) gain
-- `status`:
--   - `pending`: the row the API writes BEFORE the call. `cost_eur` holds the most the call can
--     cost (the estimate). No row, no call.
--   - `done`: the call answered. `cost_eur` holds its real cost, with its token counts.
--   - `failed`: the call threw. `cost_eur` is 0 when the provider refused it, or keeps the estimate
--     when the provider may have billed it (a timeout, a lost connection).
-- Every budget sums `cost_eur` of every status, so a call in flight, or one whose process died
-- before the second write, stays counted at its estimate. No sweeper is needed.
--
-- `status` has NO default. The column is added with the default `done`, which every existing row
-- takes (they are all completed calls, and Postgres 11+ stores the default without a rewrite),
-- then the default is dropped: a writer that leaves `status` out is refused (23502) instead of
-- writing an unfinished call as `done`. The CHECK is dropped by its name before it is added, so
-- the file can run again.
--
-- `platform_ai_usage_log` also gains `model` (the other two tables have it, 0117 and 0121), so the
-- API's one meter writes the same columns to all three tables.
--
-- No new table, function, index, grant or read rule: the three tables stay closed (0274, 0121).
-- Check 26 of the RLS probe proves each CHECK and the missing default on the live database.

alter table public.ai_usage_log add column if not exists status text not null default 'done';
alter table public.ai_usage_log alter column status drop default;
alter table public.ai_usage_log drop constraint if exists ai_usage_log_status_check;
alter table public.ai_usage_log add constraint ai_usage_log_status_check
  check (status in ('pending', 'done', 'failed'));

alter table public.fighter_ai_usage_log add column if not exists status text not null default 'done';
alter table public.fighter_ai_usage_log alter column status drop default;
alter table public.fighter_ai_usage_log drop constraint if exists fighter_ai_usage_log_status_check;
alter table public.fighter_ai_usage_log add constraint fighter_ai_usage_log_status_check
  check (status in ('pending', 'done', 'failed'));

alter table public.platform_ai_usage_log add column if not exists status text not null default 'done';
alter table public.platform_ai_usage_log alter column status drop default;
alter table public.platform_ai_usage_log drop constraint if exists platform_ai_usage_log_status_check;
alter table public.platform_ai_usage_log add constraint platform_ai_usage_log_status_check
  check (status in ('pending', 'done', 'failed'));

alter table public.platform_ai_usage_log add column if not exists model text;
