'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { PoolRoundTie } from '@myclash/types/tournament-format';

/** Every tie answered: each picks as many as it has places. */
export const tiesPicked = (ties: readonly PoolRoundTie[], pick: readonly string[]): boolean =>
  ties.every((tie) => tie.entrantIds.filter((id) => pick.includes(id)).length === tie.places);

/**
 * The ties at the cut before a draw (S2 part 2, Task 16; spec "A tie at the cut"): one group of
 * boxes per tie, as many to tick as it has places. The draw stays closed until each is answered;
 * the pick goes with the draw, and the alphabet never decides.
 */
export function TiePick({
  ties,
  pick,
  onPick,
  nameOf,
  poolNameOf,
  tiered = false,
}: {
  ties: readonly PoolRoundTie[];
  pick: readonly string[];
  onPick: (pick: string[]) => void;
  nameOf: (entrantId: string) => string;
  poolNameOf: (poolId: string) => string | null;
  /** The next round has levels (S2 part 3): each tie says the level its places go into. */
  tiered?: boolean;
}) {
  const { t } = useI18n();
  const into = ties[0]?.into;
  return (
    <div className="space-y-3">
      {tiered && into && (
        <p className="text-sm font-semibold text-foreground">
          {into === 'upper'
            ? t('organizer.pools.rounds.tieIntoUpper')
            : t('organizer.pools.rounds.tieIntoLower')}
        </p>
      )}
      {ties.map((tie) => (
        <TieGroup
          key={`${tie.poolId ?? 'all'}-${tie.entrantIds.join()}`}
          tie={tie}
          pick={pick}
          onPick={onPick}
          nameOf={nameOf}
          poolName={tie.poolId ? poolNameOf(tie.poolId) : null}
        />
      ))}
    </div>
  );
}

/** One tie: as many boxes to tick as it has places. */
function TieGroup({
  tie,
  pick,
  onPick,
  nameOf,
  poolName,
}: {
  tie: PoolRoundTie;
  pick: readonly string[];
  onPick: (pick: string[]) => void;
  nameOf: (entrantId: string) => string;
  poolName: string | null;
}) {
  const { t } = useI18n();
  const ticked = tie.entrantIds.filter((id) => pick.includes(id)).length;
  return (
    <fieldset className="space-y-1 rounded-md border border-warning/30 bg-warning/10 p-3">
      <legend className="px-1 text-sm font-semibold text-warning">
        {poolName
          ? t('organizer.pools.rounds.tieLegendPool', { pool: poolName, places: tie.places })
          : t('organizer.pools.rounds.tieLegend', { places: tie.places })}
      </legend>
      {tie.entrantIds.map((id) => {
        const checked = pick.includes(id);
        return (
          <label key={id} className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={checked}
              disabled={!checked && ticked >= tie.places}
              onChange={() => onPick(checked ? pick.filter((each) => each !== id) : [...pick, id])}
            />
            {nameOf(id)}
          </label>
        );
      })}
    </fieldset>
  );
}
