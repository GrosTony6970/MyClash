-- 0377: an organiser says "seen" to a winner decision, on the Live board (ruling 2056).
--
-- The table records that the head referee gave a Match to one side (`match_forfeits`, reason
-- `referee_decision`, policy `keep_current`). The Live board shows it on the piste until somebody
-- acknowledges it. It is read from the record, not from the tablet's one call flag
-- (`event_staff_accounts.needs_attention`): a medic call and a decision then show together, and a
-- piste with no PIN account is covered too.
--
-- WHAT CHANGES. One column, null until the acknowledgement, and an index of the few rows that wait:
-- every open board asks for them each seven seconds.
--
-- WHAT DOES NOT CHANGE. A take-back of the decision (`voided_at`) takes it off the board by itself.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- No new table, policy, function or grant. `match_forfeits` stays closed to both web roles (0238).

alter table public.match_forfeits add column if not exists acknowledged_at timestamptz;

comment on column public.match_forfeits.acknowledged_at is
  'When an organiser acknowledged a winner decision on the Live board; null: not yet, or another kind of record.';

create index if not exists match_forfeits_decisions_waiting_idx
  on public.match_forfeits (match_id)
  where reason = 'referee_decision' and score_policy = 'keep_current'
    and voided_at is null and acknowledged_at is null;
