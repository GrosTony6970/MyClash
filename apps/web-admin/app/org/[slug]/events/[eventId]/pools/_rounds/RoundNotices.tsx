'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { PoolRoundSeat, PoolRoundState } from '@myclash/types/tournament-format';

/**
 * What a round says beside its Pools (S2 part 2, Task 16): a drawn round that no longer agrees with
 * the results of the round before (spec, call 5), each Fighter with her level in a round with
 * levels (S2 part 3), its bouts between Fighters who already met, and its bouts with no time.
 * Notes: they block nothing.
 */
export function RoundNotices({
  state,
  nameOf,
  team,
}: {
  state: PoolRoundState;
  nameOf: (entrantId: string) => string;
  /** A team Tournament: its repeated bouts are between teams (slice 6 part 2). */
  team: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      <Disagrees state={state} nameOf={nameOf} />
      {(state.repeatedBouts ?? 0) > 0 && (
        <p className="text-sm text-foreground-secondary">
          {t(team ? 'organizer.pools.rounds.repeatedTeams' : 'organizer.pools.rounds.repeated', {
            count: state.repeatedBouts ?? 0,
          })}
        </p>
      )}
      {state.boutsWithoutTime.length > 0 && (
        <p className="text-sm text-foreground-secondary">
          {t('organizer.pools.rounds.noTime', { codes: state.boutsWithoutTime.join(', ') })}
        </p>
      )}
    </>
  );
}

/** A drawn round that no longer agrees with the round before: who should and should not be in. */
function Disagrees({
  state,
  nameOf,
}: {
  state: PoolRoundState;
  nameOf: (entrantId: string) => string;
}) {
  const { t } = useI18n();
  const agrees = state.agrees;
  if (!agrees || agrees.agrees) return null;
  const nameIn = ({ entrantId, tier }: PoolRoundSeat) => {
    const name = nameOf(entrantId);
    if (tier === 'upper') return t('organizer.pools.rounds.seatInTier.upper', { name });
    if (tier === 'lower') return t('organizer.pools.rounds.seatInTier.lower', { name });
    return name;
  };
  const names = (seats: readonly PoolRoundSeat[]) => seats.map(nameIn).join(', ');
  return (
    <div
      role="alert"
      className="space-y-1 rounded-lg border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning"
    >
      <p className="font-semibold">
        {t('organizer.pools.rounds.disagrees', { round: state.round, before: state.round - 1 })}
      </p>
      {agrees.shouldBeIn.length > 0 && (
        <p>{t('organizer.pools.rounds.shouldBeIn', { names: names(agrees.shouldBeIn) })}</p>
      )}
      {agrees.shouldNotBeIn.length > 0 && (
        <p>{t('organizer.pools.rounds.shouldNotBeIn', { names: names(agrees.shouldNotBeIn) })}</p>
      )}
    </div>
  );
}
