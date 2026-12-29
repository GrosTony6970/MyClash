'use client';

import { useState } from 'react';
import { Modal } from '@myclash/ui';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import type { PoolRoundTie } from '@myclash/types/tournament-format';
import { getPublicApiUrl } from '@/lib/api-url';
import { TiePick, tiesPicked } from '../pools/_rounds/TiePick';

/** A tie at the last bracket seat, as the 409 `level_at_cut` names it (`TieWords` in the API). */
export interface LevelTie extends PoolRoundTie {
  poolName: string | null;
  /** In the order of `entrantIds`, as `clubs`. */
  names: string[];
  clubs: Array<string | null>;
}

/** The ties a fill or a reseed was refused for; null for any other answer. */
export function levelTiesOf(r: ApiFailure): LevelTie[] | null {
  if (r.kind !== 'http' || r.code !== 'level_at_cut') return null;
  const ties = r.details?.['ties'];
  return Array.isArray(ties) ? (ties as LevelTie[]) : null;
}

/** Two Fighters of one name are told apart by their clubs. */
function nameIn(ties: readonly LevelTie[], entrantId: string): string {
  const all = ties.flatMap((tie) => tie.names);
  const tie = ties.find((each) => each.entrantIds.includes(entrantId));
  if (!tie) return '';
  const at = tie.entrantIds.indexOf(entrantId);
  const [name, club] = [tie.names[at] ?? '', tie.clubs[at]];
  const twice = all.filter((each) => each === name).length > 1;
  return twice && club ? `${name} (${club})` : name;
}

/** Stores one answer per tie: who takes its seats, and who does not. */
function useSeatAnswer(tournamentId: string, ties: LevelTie[], onStored: () => void) {
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(pick: readonly string[]) {
    setSaving(true);
    setError(null);
    for (const { poolId, entrantIds } of ties) {
      const goOn = entrantIds.filter((id) => pick.includes(id));
      const stay = entrantIds.filter((id) => !pick.includes(id));
      const path = `/api/v1/tournaments/${tournamentId}/level-picks`;
      const body = { kind: 'seats', groups: [goOn, stay], poolId };
      const r = await apiRequest(getPublicApiUrl(), path, { method: 'POST', body });
      if (!r.ok) {
        setSaving(false);
        setError(
          r.kind === 'http' && r.code === 'level_run_changed'
            ? t('organizer.bracket.levelSeats.changed')
            : failureMessage(r, t, t('organizer.bracket.levelSeats.failed')),
        );
        return;
      }
    }
    onStored();
  }
  return { save, saving, error };
}

/**
 * Who takes the last bracket seats, among entrants exactly level (operator, 2026-12-25): the fill
 * stopped and asks here; the alphabet never decides. The answer is stored, then `onStored` presses the
 * fill or the reseed again. The caller draws a new one (its `key`) for each question.
 */
export function LevelSeatsDialog({
  tournamentId,
  ties,
  onStored,
  onClose,
}: {
  tournamentId: string;
  ties: LevelTie[];
  onStored: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [pick, setPick] = useState<string[]>([]);
  const { save, saving, error } = useSeatAnswer(tournamentId, ties, onStored);
  const footer = (
    <DialogButtons
      saving={saving}
      ready={tiesPicked(ties, pick)}
      onSave={() => void save(pick)}
      onClose={onClose}
    />
  );
  return (
    <Modal
      open
      onClose={onClose}
      busy={saving}
      title={t('organizer.bracket.levelSeats.title')}
      description={t('organizer.bracket.levelSeats.description')}
      footer={footer}
    >
      {error && (
        <p role="alert" className="mb-3 text-sm text-danger">
          {error}
        </p>
      )}
      <TiePick
        ties={ties}
        pick={pick}
        onPick={setPick}
        nameOf={(id) => nameIn(ties, id)}
        poolNameOf={(poolId) => ties.find((tie) => tie.poolId === poolId)?.poolName ?? null}
      />
    </Modal>
  );
}

function DialogButtons({
  saving,
  ready,
  onSave,
  onClose,
}: {
  saving: boolean;
  ready: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex justify-end gap-2">
      <button
        type="button"
        onClick={onClose}
        disabled={saving}
        className="rounded-md border border-border px-3 py-1.5 text-sm font-semibold text-foreground-secondary disabled:opacity-50"
      >
        {t('actions.cancel')}
      </button>
      <button
        type="button"
        onClick={onSave}
        disabled={saving || !ready}
        className="rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-accent-foreground disabled:opacity-50"
      >
        {t('organizer.bracket.levelSeats.save')}
      </button>
    </div>
  );
}
