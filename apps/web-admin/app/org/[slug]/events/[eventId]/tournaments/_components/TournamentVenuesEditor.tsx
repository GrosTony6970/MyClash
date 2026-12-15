'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useState } from 'react';
import { useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { PhaseVenuePicks } from '../_shared/PhaseVenuePicks';
import { usePhaseVenues, type PhaseVenueKind, type PhaseVenues } from '../_shared/usePhaseVenues';
import { useDirtyReport } from '../_shared/useSavedSnapshot';

const apiUrl = getPublicApiUrl();

/**
 * The settings Format tab: the venue of each phase (`PhaseVenuePicks`, shared with the wizard's
 * Format step). Saving stores INTENT: it steers future scheduling but does not move existing
 * matches. The explicit "Move now" buttons re-point a phase's already-scheduled matches on demand;
 * they are the settings' alone, a Tournament in the wizard has no match to move.
 */
export function TournamentVenuesEditor({
  tournamentId,
  eventId,
  readOnly,
  readOnlyWhy,
  onDirtyChange,
}: {
  tournamentId: string;
  eventId: string;
  /**
   * The server refuses the save and the three moves: the Event is archived, or the reader is
   * below admin (ruling 101).
   */
  readOnly: boolean;
  /** Why, the sentence the closed Save carries. */
  readOnlyWhy: string | undefined;
  /** A pick not saved yet (O15): the settings page asks before it is lost. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const phases = usePhaseVenues(tournamentId, eventId);
  useDirtyReport(phases.dirty, onDirtyChange);

  async function save() {
    if (await phases.save()) toast.success(t('organizer.tournaments.venuesEditor.saved'));
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
          {t('organizer.tournaments.settings.tabs.format')}
        </h2>
        <p className="mt-1 text-sm text-muted">{t('organizer.tournaments.venuesEditor.help')}</p>
      </div>
      <PhaseVenuePicks phases={phases} />
      <button
        type="button"
        onClick={() => void save()}
        disabled={phases.saving || phases.venues.length === 0 || readOnly}
        title={readOnlyWhy}
        className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
      >
        {phases.saving ? t('common.saving') : t('organizer.tournaments.settings.save')}
      </button>
      <MoveNow tournamentId={tournamentId} saved={phases.saved} readOnly={readOnly} />
    </div>
  );
}

/** Moves the matches a phase already has onto its SAVED venue: none for a phase with none. */
function MoveNow({
  tournamentId,
  saved,
  readOnly,
}: {
  tournamentId: string;
  saved: PhaseVenues;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [moving, setMoving] = useState<PhaseVenueKind | null>(null);

  async function moveNow(kind: PhaseVenueKind) {
    setMoving(kind);
    const r = await apiRequest<{ moved?: number }>(
      apiUrl,
      // The Pools: round 1's bouts, the round this tab picks a venue for.
      `/api/v1/tournaments/${tournamentId}/phase-venues/${kind}/apply${kind === 'pool' ? '?round=1' : ''}`,
      { method: 'POST' },
    );
    setMoving(null);
    if (r.ok) {
      toast.success(t('organizer.tournaments.venuesEditor.moved', { count: r.data.moved ?? 0 }));
      return;
    }
    // Moving a phase to another venue is refused by what is already booked
    // there. That is the sentence an organiser needs mid-event.
    const message = failureMessage(r, t, t('organizer.tournaments.venuesEditor.moveError'));
    if (message) toast.error(message);
  }

  const LABELS: Array<[PhaseVenueKind, string]> = [
    ['pool', t('organizer.tournaments.venuesEditor.movePools')],
    ['swiss', t('organizer.tournaments.venuesEditor.moveSwiss')],
    ['bracket', t('organizer.tournaments.venuesEditor.moveBracket')],
  ];
  const movable = LABELS.filter(([kind]) => saved[kind]);
  if (movable.length === 0) return null;
  return (
    <div className="rounded-md border border-border bg-background p-4">
      <p className="text-sm text-foreground-secondary">
        {t('organizer.tournaments.venuesEditor.moveHelp')}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {movable.map(([kind, label]) => (
          <button
            key={kind}
            type="button"
            onClick={() => void moveNow(kind)}
            disabled={moving !== null || readOnly}
            className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background disabled:opacity-50"
          >
            {moving === kind ? t('common.saving') : label}
          </button>
        ))}
      </div>
    </div>
  );
}
