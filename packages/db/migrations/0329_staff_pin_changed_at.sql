-- 0329: a new PIN ends the scoring pads signed in with the old one (ruling 1051).
--
-- Marie lends her tablet to a stranger, or a volunteer leaves for the day. The organiser gives
-- Marie's staff account a new PIN. Until now the tablet that was signed in with the old PIN kept
-- scoring until the Event closed: the staff session (the `mc_staff` token) carries the moment it
-- was issued (`iat`), and nothing compared it with anything. Disabling an account already cut a live
-- pad, because the session check reads the account's status on every request.
--
-- WHAT CHANGES. One column, `pin_changed_at`: when this account's current PIN was set. The API
-- writes it on create and on every PIN reset. A sign-in reads it in the same row read as the PIN
-- hash it checks, and the token carries that value. The per-request session check reads it with
-- the status and refuses a token that carries another value, or none.
--
-- Existing rows take their `created_at`. Every pad signed in before the API that reads this column
-- carries no value and signs in again. Never NULL: a token with no value must never equal it.
--
-- WHAT DOES NOT CHANGE. RLS: the table keeps its rules; no web role reads this column (the API reads
-- it with the service role). No other table.

ALTER TABLE event_staff_accounts
  ADD COLUMN IF NOT EXISTS pin_changed_at TIMESTAMPTZ;

UPDATE event_staff_accounts SET pin_changed_at = created_at WHERE pin_changed_at IS NULL;

ALTER TABLE event_staff_accounts
  ALTER COLUMN pin_changed_at SET DEFAULT NOW(),
  ALTER COLUMN pin_changed_at SET NOT NULL;

COMMENT ON COLUMN event_staff_accounts.pin_changed_at IS
  'When the current PIN was set. A staff session carries the value it signed in with; another value is refused.';

NOTIFY pgrst, 'reload schema';
