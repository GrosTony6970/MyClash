-- 0310: the Tournament creation wizard has three steps (wizard plan, S1; decision 6).
--
-- Marie creates "Open Sabre". The wizard walked four steps and recorded the highest one she saved
-- (`tournaments.wizard_step`, 0144: 1 to 4). It has three now: Tournament, Format, Match rules.
--
-- WHAT CHANGES.
--   1. A recorded step 4, the old last step, becomes 3, the new last step: that draft has nothing
--      left to resume, before and after. A recorded 3 was "Display", one step before the end: it
--      now reads as finished too, and its draft opens from the list like any other.
--   2. The column takes 1 to 3. 0144 wrote its check without a name, so Postgres named it
--      `tournaments_wizard_step_check`; it is dropped by that name and written again under it.
--
-- WHO WRITES IT. The wizard alone: its create (`wizardStep: 1`) and each later step's save. A
-- Tournament made any other way records none. No web role writes `tournaments` (0216).
--
-- THE RACE. Migrations run while the old API is still up (`infra/scripts/deploy.sh`). An old wizard
-- that finishes meanwhile sends 4: the check refuses it and that save answers an error; nothing of
-- the Tournament is lost, and the new wizard records 3.

update public.tournaments set wizard_step = 3 where wizard_step > 3;

alter table public.tournaments
  drop constraint if exists tournaments_wizard_step_check,
  add constraint tournaments_wizard_step_check
    check (wizard_step is null or wizard_step between 1 and 3);

comment on column public.tournaments.wizard_step is
  'Highest creation-wizard step saved (1 Tournament, 2 Format, 3 Match rules). NULL: the wizard did not make this Tournament. Monotonic: saving an earlier step never lowers it.';
