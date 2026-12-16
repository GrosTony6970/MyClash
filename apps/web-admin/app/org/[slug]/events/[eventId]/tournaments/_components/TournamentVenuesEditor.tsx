'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useState } from 'react';
import { useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { formatUses } from '@myclash/types/tournament-format';
import { getPublicApiUrl } from '@/lib/api-url';
import { FormatFields } from '../_shared/FormatFields';
import { PhaseVenuePicks, shownVenueKinds } from '../_shared/PhaseVenuePicks';
import { usePhaseVenues, type PhaseVenueKind, type PhaseVenues } from '../_shared/usePhaseVenues';
import { useTournamentFormat } from '../_shared/useTournamentFormat';
import { useDirtyReport } from '../_shared/useSavedSnapshot';

const apiUrl = getPublicApiUrl();

interface VenuesEditorProps {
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
}

/**
 * The settings Format tab: the format's card and its parts (`FormatFields`), then the venue of each
 * phase it uses (`PhaseVenuePicks`), both shared with the wizard's Format step. One Save: the format, then
 * the venues; a refused format stops it. Saving a venue stores INTENT: it steers future scheduling
 * but does not move existing matches. The explicit "Move now" buttons re-point a phase's already-scheduled matches on demand;
 * they are the settings' alone, a Tournament in the wizard has no match to move.
 */
export function TournamentVenuesEditor({
  tournamentId,
  eventId,
  readOnly,
  readOnlyWhy,
  onDirtyChange,
}: VenuesEditorProps) {
  const { t } = useI18n();
  const { phases, format, savable, save, ...shows } = useFormatTab(tournamentId, eventId);
  useDirtyReport(phases.dirty || format.dirty, onDirtyChange);

  return (
    <div className="space-y-4">
      <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
        {t('organizer.tournaments.settings.tabs.format')}
      </h2>
      {format.completed && (
        <p role="status" className="rounded-md border border-border bg-background p-3 text-sm">
          {t('organizer.tournaments.formatCards.refusal.completed')}
        </p>
      )}
      <fieldset disabled={readOnly || format.completed} className="min-w-0">
        <FormatFields format={format} />
      </fieldset>
      <p className="text-sm text-muted">{t('organizer.tournaments.venuesEditor.help')}</p>
      <PhaseVenuePicks phases={phases} uses={shows.uses} rounds={shows.rounds} />
      {!format.completed && (
        <SaveButton
          saving={phases.saving || format.saving}
          closed={!savable || readOnly}
          why={readOnlyWhy}
          onSave={save}
        />
      )}
      <MoveNow
        tournamentId={tournamentId}
        saved={phases.saved}
        shown={shows.shown}
        readOnly={readOnly}
      />
    </div>
  );
}

/** The tab's one Save; `why` says why it is closed, for a reader who may not save. */
function SaveButton(props: {
  saving: boolean;
  closed: boolean;
  why: string | undefined;
  onSave: () => Promise<void>;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={() => void props.onSave()}
      disabled={props.saving || props.closed}
      title={props.why}
      className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
    >
      {props.saving ? t('common.saving') : t('organizer.tournaments.settings.save')}
    </button>
  );
}

/** The tab's two halves and its one Save: the format, then the venues; a refused format stops it. */
function useFormatTab(tournamentId: string, eventId: string) {
  const { t } = useI18n();
  const toast = useToast();
  const phases = usePhaseVenues(tournamentId, eventId);
  const format = useTournamentFormat(tournamentId);
  const rounds = format.team ? 1 : format.format.poolRounds;
  const uses = formatUses(format.format);
  // Venues read whole, and at least one to pick: a save from a failed read would write "none"
  // over venues nobody saw.
  const venuesSavable = phases.status === 'ready' && phases.venues.length > 0;

  async function save() {
    if (!(await format.save())) return;
    if (venuesSavable && !(await phases.save(rounds))) return;
    toast.success(t('organizer.tournaments.venuesEditor.saved'));
  }
  // The phases the picks and "Move now" show: those the format uses.
  const shown = shownVenueKinds(rounds, uses);
  return { phases, format, rounds, uses, shown, savable: venuesSavable || format.dirty, save };
}

/** "Move now" of a phase: a pool round's bouts by its round, Swiss and the bracket whole. */
const POOL_ROUND_OF: Partial<Record<PhaseVenueKind, number>> = { pool: 1, pool2: 2, pool3: 3 };
function applyPath(tournamentId: string, kind: PhaseVenueKind): string {
  const round = POOL_ROUND_OF[kind];
  // Each path written whole: the route contract test reads the literal.
  return round
    ? `/api/v1/tournaments/${tournamentId}/phase-venues/pool/apply?round=${round}`
    : `/api/v1/tournaments/${tournamentId}/phase-venues/${kind}/apply`;
}

/**
 * Moves the matches a phase already has onto its SAVED venue: none for a phase with none, nor for
 * one the format hides (`shown`, as the picks).
 */
function MoveNow({
  tournamentId,
  saved,
  shown,
  readOnly,
}: {
  tournamentId: string;
  saved: PhaseVenues;
  shown: PhaseVenueKind[];
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const { moving, moveNow } = useMoveNow(tournamentId);
  const LABELS: Array<[PhaseVenueKind, string]> = [
    ['pool', t('organizer.tournaments.venuesEditor.movePools')],
    ['pool2', t('organizer.tournaments.venuesEditor.movePoolsRound', { round: 2 })],
    ['pool3', t('organizer.tournaments.venuesEditor.movePoolsRound', { round: 3 })],
    ['swiss', t('organizer.tournaments.venuesEditor.moveSwiss')],
    ['bracket', t('organizer.tournaments.venuesEditor.moveBracket')],
  ];
  const movable = LABELS.filter(([kind]) => saved[kind] && shown.includes(kind));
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

/** The move of one phase's matches, and its answer said in words. */
function useMoveNow(tournamentId: string) {
  const { t } = useI18n();
  const toast = useToast();
  const [moving, setMoving] = useState<PhaseVenueKind | null>(null);

  async function moveNow(kind: PhaseVenueKind) {
    setMoving(kind);
    const r = await apiRequest<{ moved?: number }>(apiUrl, applyPath(tournamentId, kind), {
      method: 'POST',
    });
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
  return { moving, moveNow };
}
