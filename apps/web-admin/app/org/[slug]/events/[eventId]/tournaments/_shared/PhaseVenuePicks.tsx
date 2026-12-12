'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { RulesFormState } from './RulesFormState';
import type { PhaseVenueKind, PhaseVenuesState, VenueOption } from './usePhaseVenues';

/**
 * The venue picks of a Tournament's phases, for the settings Format tab and the wizard's Format
 * step. Each surface owns its save (`usePhaseVenues`).
 */
export function PhaseVenuePicks({ phases }: { phases: PhaseVenuesState }) {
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
  const LABELS: Record<PhaseVenueKind, string> = {
    pool: t('organizer.tournaments.venuesEditor.pools'),
    swiss: t('organizer.tournaments.venuesEditor.swiss'),
    bracket: t('organizer.tournaments.venuesEditor.bracket'),
  };
  return (
    <fieldset className="space-y-3 rounded-md border border-border p-4">
      {(['pool', 'swiss', 'bracket'] as const).map((kind) => (
        <VenueSelect
          key={kind}
          label={LABELS[kind]}
          value={phases.picks[kind]}
          venues={phases.venues}
          onChange={(id) => phases.pick(kind, id)}
        />
      ))}
    </fieldset>
  );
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
