'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { bestOfOptions } from '@/lib/best-of-options';
import type { FormatUses } from '@myclash/types/tournament-format';
import type { WizardMatchFormat } from './match-format-form';
import { NumberField, SelectField } from './rule-fields';

/**
 * The settings a Match format holds per phase, as one table (wizard plan, B6): a column per phase
 * (Pools, Bracket, Finals), a row per setting. A cell's own label stays for a screen reader with
 * the full name ("Pool match time"): the headers name it on screen.
 */

type Phase = 'pool' | 'bracket' | 'finals';
const PHASES: readonly Phase[] = ['pool', 'bracket', 'finals'];

const COLUMN: Record<Phase, string> = {
  pool: 'organizer.tournaments.settings.phaseGrid.pool',
  bracket: 'organizer.tournaments.settings.phaseGrid.bracket',
  finals: 'organizer.tournaments.settings.phaseGrid.finals',
};
const CELL = {
  time: {
    pool: 'organizer.tournaments.settings.timePool',
    bracket: 'organizer.tournaments.settings.timeBracket',
    finals: 'organizer.tournaments.settings.timeFinals',
  },
  rounds: {
    pool: 'organizer.tournaments.settings.bestOfPool',
    bracket: 'organizer.tournaments.settings.bestOfBracket',
    finals: 'organizer.tournaments.settings.bestOfFinals',
  },
  venues: {
    pool: 'organizer.tournaments.settings.venuesPerRoundPool',
    bracket: 'organizer.tournaments.settings.venuesPerRoundBracket',
    finals: 'organizer.tournaments.settings.venuesPerRoundFinals',
  },
} as const satisfies Record<string, Record<Phase, string>>;

interface Rows {
  data: WizardMatchFormat;
  /** What the ruleset starts from; none: no badge, no Reset. */
  start: WizardMatchFormat | null;
  set: (next: Partial<WizardMatchFormat>) => void;
}

/** A row's columns: the phases the format uses. */
type Shown = Rows & { phases: readonly Phase[] };

/**
 * The columns of a format (S3): Pools for a format with Pools or Swiss (a Swiss round is played
 * by the Pools' rules), Bracket and Finals for one with a bracket. A hidden column's values stay
 * in the form: a save sends them back as they were.
 */
const phasesOf = (uses: FormatUses): readonly Phase[] =>
  PHASES.filter((p) => (p === 'pool' ? uses.pools || uses.swiss : uses.bracket));

export function PhaseGrid({
  rounds,
  venues,
  loaded,
  uses,
  ...rows
}: Rows & {
  /** The best-of in force as read: a select keeps offering it (a 9 is no standard choice). */
  loaded: Partial<Record<Phase, number>> | undefined;
  /** Whether the Rounds row shows (a series of duels hides it). */
  rounds: boolean;
  /** Whether the Won venues row shows (venues mode). */
  venues: boolean;
  /** The phases the Tournament's format uses (S3). */
  uses: FormatUses;
}) {
  const { t } = useI18n();
  const shown = { ...rows, phases: phasesOf(uses) };
  return (
    <table className="w-full table-fixed text-sm">
      <caption className="sr-only">{t('organizer.tournaments.settings.phaseGrid.caption')}</caption>
      <thead>
        <tr>
          <td className="w-1/4" />
          {shown.phases.map((p) => (
            <th key={p} scope="col" className="pb-1 pr-3 text-left text-xs font-semibold">
              {t(COLUMN[p])}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        <TimeRow {...shown} />
        {rounds && <RoundsRow {...shown} loaded={loaded} />}
        {venues && <VenuesRow {...shown} />}
      </tbody>
    </table>
  );
}

/** A row: its name (and help) as the row header, then one cell per phase shown. */
function GridRow({
  label,
  hint,
  phases,
  cell,
}: {
  label: string;
  hint?: string;
  phases: readonly Phase[];
  cell: (p: Phase) => ReactNode;
}) {
  return (
    <tr className="border-t border-border align-top">
      <th scope="row" className="py-2 pr-3 text-left font-medium">
        <span className="block text-xs text-foreground-secondary">{label}</span>
        {hint && <span className="mt-1 block text-xs font-normal text-muted">{hint}</span>}
      </th>
      {phases.map((p) => (
        <td key={p} className="py-2 pr-3">
          {cell(p)}
        </td>
      ))}
    </tr>
  );
}

function TimeRow({ data, start, set, phases }: Shown) {
  const { t } = useI18n();
  return (
    <GridRow
      label={t('organizer.tournaments.settings.phaseGrid.time')}
      hint={t('organizer.tournaments.settings.phaseGrid.timeHelp')}
      phases={phases}
      cell={(p) => (
        <NumberField
          hideLabel
          label={t(CELL.time[p])}
          value={data.timeLimitsSeconds[p]}
          defaultValue={start?.timeLimitsSeconds[p]}
          onChange={(v) => set({ timeLimitsSeconds: { ...data.timeLimitsSeconds, [p]: v } })}
          min={0}
          max={3600}
          suffix="s"
        />
      )}
    />
  );
}

function RoundsRow({
  data,
  start,
  set,
  phases,
  loaded,
}: Shown & { loaded: Partial<Record<Phase, number>> | undefined }) {
  const { t } = useI18n();
  return (
    <GridRow
      label={t('organizer.tournaments.settings.phaseGrid.rounds')}
      hint={t('organizer.tournaments.settings.bestOfHelp')}
      phases={phases}
      cell={(p) => (
        <SelectField
          hideLabel
          label={t(CELL.rounds[p])}
          value={String(data.bestOf[p])}
          defaultValue={start ? String(start.bestOf[p]) : undefined}
          onChange={(v) => set({ bestOf: { ...data.bestOf, [p]: Number(v) } })}
          options={bestOfOptions(t, data.bestOf[p], start?.bestOf[p], loaded?.[p])}
        />
      )}
    />
  );
}

function VenuesRow({ data, start, set, phases }: Shown) {
  const { t } = useI18n();
  return (
    <GridRow
      label={t('organizer.tournaments.settings.phaseGrid.venues')}
      hint={t('organizer.tournaments.settings.phaseGrid.venuesHelp')}
      phases={phases}
      cell={(p) => (
        <NumberField
          hideLabel
          label={t(CELL.venues[p])}
          value={data.venuesPerRound[p]}
          defaultValue={start?.venuesPerRound[p]}
          onChange={(v) => set({ venuesPerRound: { ...data.venuesPerRound, [p]: v } })}
          min={1}
          max={50}
        />
      )}
    />
  );
}
