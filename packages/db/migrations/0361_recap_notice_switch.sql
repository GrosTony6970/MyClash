-- 0361: the switch of the message "Your recap is ready" (ruling 1914).
--
-- On the morning after an Event's last day, everybody who did something there gets one message (ruling
-- 1906). This switch turns it off, push and email ("off means off", ARCHITECTURE §11ter, ruling 200). On by
-- default, for the rows that exist too: one message for each Event. The 0266 shape.

ALTER TABLE notification_preferences
  ADD COLUMN IF NOT EXISTS recap_ready BOOLEAN NOT NULL DEFAULT TRUE;

NOTIFY pgrst, 'reload schema';
