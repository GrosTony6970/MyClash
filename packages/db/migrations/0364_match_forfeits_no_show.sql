-- ─────────────────────────────────────────────────────────────────────────────
-- 0364 — a forfeit reason for a Fighter who did not come (UX U5, the operator's ruling of 2026-12-25).
--
-- Ana is called to piste 2 and is not there. The organiser had to record "Voluntary", and the debrief
-- then said that she withdrew. `no_show` is that story. It has no rule of its own: a penalty ruleset's
-- rule for a voluntary withdrawal decides what the bout counts as and what happens to the Fighter
-- (`forfeitRuleReasonOf`, @myclash/types/forfeit-rules), so no stored ruleset changes.
--
-- The reasons are listed by `FORFEIT_REASONS` and `OVERRIDE_REASONS` (@myclash/rulesets); this CHECK
-- is their copy. Only the CHECK changes: no table, rule, function or grant does.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE match_forfeits
  DROP CONSTRAINT IF EXISTS match_forfeits_reason_allowed;
ALTER TABLE match_forfeits
  ADD CONSTRAINT match_forfeits_reason_allowed
  CHECK (reason IN (
    -- forfeits: a fighter stopped fighting, or never came
    'injury', 'voluntary', 'no_show', 'black_card_1', 'black_card_2', 'conduct_violation',
    -- overrides: the recorded result was wrong
    'referee_decision', 'admin_correction', 'technical_failure'
  ));

-- A drop that matched nothing would leave the old CHECK beside the new one, and every "no_show" would
-- be refused on an Event day: said here instead.
DO $$
DECLARE
  refusing TEXT;
BEGIN
  SELECT string_agg(c.conname, ', ')
    INTO refusing
    FROM pg_constraint c
   WHERE c.conrelid = 'public.match_forfeits'::regclass
     AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) LIKE '%voluntary%'
     AND pg_get_constraintdef(c.oid) NOT LIKE '%no_show%';
  IF refusing IS NOT NULL THEN
    RAISE EXCEPTION 'match_forfeits still refuses the reason no_show: %', refusing;
  END IF;
END $$;

COMMENT ON COLUMN match_forfeits.reason IS
  'Forfeit: injury | voluntary | no_show | black_card_1 | black_card_2 | conduct_violation. Override: referee_decision | admin_correction | technical_failure.';
