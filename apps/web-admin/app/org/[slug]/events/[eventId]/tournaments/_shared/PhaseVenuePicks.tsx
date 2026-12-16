'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { FormatUses } from '@myclash/types/tournament-format';
import { RulesFormState } from './RulesFormState';
import {
  POOL_ROUND_KIND,
  type PhaseVenueKind,
  type PhaseVenuesState,
  type VenueOption,
} from './usePhaseVenues';

/**
 * The venue picks of a Tournament's phases, for the settings Format tab and the wizard's Format
 * step. Each surface owns its save (`usePhaseVenues`). A pick shows only for a phase the format
 * uses (`uses`, S3); a hidden pick keeps its stored venue, which the save sends back as it was.
 * With several pool rounds (`rounds`), one pick per round.
 */
export function PhaseVenuePicks({
  phases,
  uses,
  rounds = 1,
}: {
  phases: PhaseVenuesState;
  uses: FormatUses;
  rounds?: number;
}) {
  const { t } = useI18n();
  if (phases.status !== 'ready') {
    return (
      <RulesFormState
        status={phases.status}
        onRetry={phases.reload}
        failed={t('organizer.tournaments.venuesEditor.loadError')}
      />
    );
  }
  if (phases.venues.length === 0) {
    return (
      <p className="rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning">
        {t('organizer.tournaments.venuesEditor.empty')}
      </p>
    );
  }
  const picks = picksOf(rounds, uses, t);
  return (
    <fieldset className="space-y-3 rounded-md border border-border p-4">
      {picks.map(([kind, label]) => (
        <VenueSelect
          key={kind}
          label={label}
          value={phases.picks[kind]}
          venues={phases.venues}
          onChange={(id) => phases.pick(kind, id)}
        />
      ))}
    </fieldset>
  );
}

/** The phases whose venue the tab shows: the picks, and the settings' "Move now" (one owner). */
export const shownVenueKinds = (rounds: number, uses: FormatUses): PhaseVenueKind[] =>
  picksOf(rounds, uses, (key) => key).map(([kind]) => kind);

/** The picks shown, each with its label: the phases the format uses, one per pool round. */
function picksOf(
  rounds: number,
  uses: FormatUses,
  t: (key: string, values?: Record<string, string | number>) => string,
): Array<[PhaseVenueKind, string]> {
  const pools: Array<[PhaseVenueKind, string]> =
    rounds === 1
      ? [['pool', t('organizer.tournaments.venuesEditor.pools')]]
      : ([1, 2, 3] as const)
          .filter((round) => round <= rounds)
          .map((round) => [
            POOL_ROUND_KIND[round],
            t('organizer.tournaments.venuesEditor.poolsRound', { round }),
          ]);
  const swiss: [PhaseVenueKind, string] = ['swiss', t('organizer.tournaments.venuesEditor.swiss')];
  const bracket: [PhaseVenueKind, string] = [
    'bracket',
    t('organizer.tournaments.venuesEditor.bracket'),
  ];
  return [
    ...(uses.pools ? pools : []),
    ...(uses.swiss ? [swiss] : []),
    ...(uses.bracket ? [bracket] : []),
  ];
}

function VenueSelect({
  label,
  value,
  venues,
  onChange,
}: {
  label: string;
  value: string;
  venues: VenueOption[];
  onChange: (id: string) => void;
}) {
  const { t } = useI18n();
  return (
    <label className="flex items-center justify-between gap-3">
      <span className="text-sm text-foreground-secondary">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-64 rounded-md border border-border px-3 py-1.5 text-sm"
      >
        <option value="">{t('organizer.tournaments.venuesEditor.none')}</option>
        {venues.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </select>
    </label>
  );
}
