-- 0374: a hit says which target it landed on (rulings 2051 and 2053).
--
-- A club ruleset scores Head 3 and Neck 3. Anna hits the neck: the hit was saved as 3 points, and
-- nobody could tell later which of the two it was. `exchanges` takes the name of the target the
-- button showed, and the name of the target of the afterblow, which a button knows only when the
-- ruleset counts an afterblow at the value of the target it hit.
--
-- A name, not a key: a ruleset's targets are a list in its settings, and the organiser may rename a
-- button in the middle of an Event. A saved hit keeps the name it was scored under. Null: the
-- button had no name (the built-in rulesets, ruling 2052), or the hit is older than this column.
--
-- WHAT DOES NOT CHANGE. The score: no ruleset reads a name. The colour swap (0294, 0297): each name
-- belongs to a blow, the first or the afterblow, not to a colour, so it stays when
-- `first_striker_color` turns.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- No new table, rule or grant. The read rule of `exchanges` finds a row by its Match, so a name is
-- public where its hit is, over the live channel too. No web role writes it (0238).

alter table public.exchanges
  add column if not exists first_strike_target text,
  add column if not exists afterblow_target text,
  drop constraint if exists exchanges_first_strike_target_length,
  add constraint exchanges_first_strike_target_length
    check (char_length(first_strike_target) between 1 and 40),
  drop constraint if exists exchanges_afterblow_target_length,
  add constraint exchanges_afterblow_target_length
    check (char_length(afterblow_target) between 1 and 40);

comment on column public.exchanges.first_strike_target is
  'The name of the target the first hit landed on, as its button showed it; null when it had none.';
comment on column public.exchanges.afterblow_target is
  'The name of the target the afterblow landed on; null when nobody said where it landed.';
