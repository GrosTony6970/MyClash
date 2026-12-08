'use client';

import { useId, type ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { mostDuelsOf } from '@myclash/types';
import { duelsRefusal } from '@myclash/types/team-duels';
import type { TeamDuels } from '@/lib/duel-seats';
import { DuelSeatsWarning } from './DuelSeatsWarning';
import { kindOfRow } from './entrant-kind';
import type { WizardMatchFormat } from './match-format-form';
import { isTeam, swapRefused, type SwapRules } from './TeamSwapFields';

/**
 * A team Tournament's series of duels on its rules screens, the wizard's Step 2 and the settings
 * tab (slice 6 plan, B11b; rulings 1239, 1240, 1245; calls 1, 38): the switch, each phase's count
 * and whether it fights every duel, the length hint, the HEMA Ratings line and the seats warning.
 *
 * The settings never change another setting for the organiser (call 38). While duels are on and
 * every phase's best-of is 1, the best-of selectors (`children`, the surface's own) are hidden: a
 * duel is one round. A best-of above 1 stays shown beside the refusal words, and the save waits
 * (`teamRulesHeld`); a swap rule beside duels shows its own refusal (`swap_with_duels`).
 */

type Phase = keyof TeamDuels;
const PHASES: readonly Phase[] = ['pool', 'bracket', 'finals'];
const COUNT_KEY: Record<Phase, string> = {
  pool: 'organizer.tournaments.settings.duels.countPool',
  bracket: 'organizer.tournaments.settings.duels.countBracket',
  finals: 'organizer.tournaments.settings.duels.countFinals',
};
const COUNTS = Array.from({ length: 10 }, (_, n) => n + 1);
const LABEL = 'mb-1 block text-xs font-medium text-foreground-secondary';

/**
 * The series a switch turns on (call 1; rulings 1239, 1240): each phase's count is the
 * Tournament's default team size, else 3; the Pools fight every duel, the bracket and the finals
 * stop when decided.
 */
export function duelsOf(teamDefaultSize: number | null): TeamDuels {
  const count = Math.min(10, Math.max(1, teamDefaultSize ?? 3));
  return {
    pool: { count, fightAll: true },
    bracket: { count, fightAll: false },
    finals: { count, fightAll: false },
  };
}

/** Whether the form's series of duels cannot be played: beside best-of above 1 in a phase. */
export function duelsRefused(rules: SwapRules): boolean {
  const { form } = rules;
  if (!form?.teamDuels || !isTeam(rules)) return false;
  return duelsRefusal({ teamDuels: form.teamDuels, bestOf: form.bestOf }, 'team') !== null;
}

/** Whether a save must wait for the team rules: a refused swap rule or series of duels. */
export const teamRulesHeld = (rules: SwapRules, venues: boolean): boolean =>
  swapRefused(rules, venues) || duelsRefused(rules);

/** Whether the best-of selectors are hidden (call 38): duels on, and every phase's best-of 1. */
const bestOfHidden = (form: WizardMatchFormat): boolean =>
  form.teamDuels !== null && PHASES.every((phase) => form.bestOf[phase] === 1);

/** The section, then the surface's best-of selectors (`children`) unless duels hide them. */
export function DuelsFields({
  rules,
  tournamentId,
  children,
}: {
  rules: SwapRules;
  tournamentId: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  const { form, setForm } = rules;
  if (!form || !isTeam(rules)) return children;
  const duels = form.teamDuels;
  const set = (teamDuels: TeamDuels | null) => setForm({ ...form, teamDuels });
  return (
    <>
      <div className="space-y-3 rounded-md border border-border p-3">
        <label className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <input
            type="checkbox"
            checked={duels !== null}
            aria-describedby={`${id}-help`}
            onChange={(e) =>
              set(e.target.checked ? duelsOf(kindOfRow(rules.row ?? {}).teamDefaultSize) : null)
            }
          />
          {t('organizer.tournaments.settings.duels.switch')}
        </label>
        <p id={`${id}-help`} className="text-xs text-muted">
          {t('organizer.tournaments.settings.duels.help')}
        </p>
        {duels && <DuelsOn duels={duels} set={set} tournamentId={tournamentId} />}
        {/* In the page while empty: a `status` region is announced only once it is there. */}
        <div role="status">
          {duelsRefused(rules) && (
            <p className="text-xs font-medium text-danger">
              {t('organizer.tournaments.settings.duels.withBestOf')}
            </p>
          )}
        </div>
      </div>
      {bestOfHidden(form) ? null : children}
    </>
  );
}

/** The fields and lines of a series that is on. The teams are read only while it is. */
function DuelsOn({
  duels,
  set,
  tournamentId,
}: {
  duels: TeamDuels;
  set: (teamDuels: TeamDuels) => void;
  tournamentId: string;
}) {
  const { t } = useI18n();
  const most = mostDuelsOf(duels);
  return (
    <>
      {PHASES.map((phase) => (
        <DuelsPhase
          key={phase}
          phase={phase}
          value={duels[phase]}
          onChange={(next) => set({ ...duels, [phase]: next })}
        />
      ))}
      {most > 1 && (
        <p className="text-xs text-muted">
          {t('organizer.tournaments.settings.duels.lengthHint', { count: most })}
        </p>
      )}
      <p className="text-xs text-muted">{t('organizer.tournaments.settings.duels.hemaRatings')}</p>
      <DuelSeatsWarning tournamentId={tournamentId} teamDuels={duels} />
    </>
  );
}

/** One phase: its count of duels (1 to 10) and whether it fights them all. */
function DuelsPhase({
  phase,
  value,
  onChange,
}: {
  phase: Phase;
  value: TeamDuels[Phase];
  onChange: (next: TeamDuels[Phase]) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <fieldset className="space-y-1">
      <legend id={id} className={LABEL}>
        {t(COUNT_KEY[phase])}
      </legend>
      <select
        aria-labelledby={id}
        value={value.count}
        onChange={(e) => onChange({ ...value, count: Number(e.target.value) })}
        className="w-32 rounded-md border border-border px-3 py-2 text-sm"
      >
        {COUNTS.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap gap-4 text-sm text-foreground">
        {[true, false].map((fightAll) => (
          <label key={String(fightAll)} className="flex items-center gap-2">
            <input
              type="radio"
              name={`${id}-mode`}
              checked={value.fightAll === fightAll}
              onChange={() => onChange({ ...value, fightAll })}
            />
            {fightAll
              ? t('organizer.tournaments.settings.duels.fightAll')
              : t('organizer.tournaments.settings.duels.stopWhenDecided')}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
