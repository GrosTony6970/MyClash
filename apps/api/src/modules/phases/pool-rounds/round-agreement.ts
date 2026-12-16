import type { PoolRoundAgreement, PoolRoundSeat, PoolTier } from '@myclash/types/tournament-format';

/** Who goes into each level of a round; a round without levels holds everyone in `upper`. */
export interface RoundPlaces {
  upper: readonly string[];
  lower: readonly string[];
}

/**
 * Whether a drawn round still holds who goes on (S2 part 2, Task 11; part 3, Task 8; spec call 5):
 * a result of round 1 corrected after the draw moves nobody by itself, and the Pools page says the
 * round no longer agrees and offers a new draw. Sets of names, never times: round 1 reopened and
 * ended the same says nothing (Review Focus 2). In a round with levels a Fighter belongs to a level,
 * so one now Lower who was drawn Upper is in both lists, each with its level. `drawn` is what the
 * draw recorded, never the seats: a move-up changes seats, not the draw (Task 9). `now` is who goes
 * where now, read with the stored picks and with the Fighters of the draw who went out since
 * counted as in (ruling 1349's rule for the bracket); null when that cannot be said any more (a
 * stored pick no longer fits a tie).
 */
export function roundAgreement(
  drawn: RoundPlaces,
  now: RoundPlaces | null,
  tiered: boolean,
): PoolRoundAgreement {
  if (now === null) return { agrees: false, shouldBeIn: [], shouldNotBeIn: [] };
  const seats = (places: RoundPlaces): PoolRoundSeat[] => {
    const tierOf = (tier: PoolTier) => (tiered ? tier : null);
    return [
      ...places.upper.map((entrantId) => ({ entrantId, tier: tierOf('upper') })),
      ...places.lower.map((entrantId) => ({ entrantId, tier: tierOf('lower') })),
    ];
  };
  const keyOf = (seat: PoolRoundSeat) => `${seat.entrantId}@${seat.tier ?? ''}`;
  const [before, after] = [seats(drawn), seats(now)];
  const drawnKeys = new Set(before.map(keyOf));
  const nowKeys = new Set(after.map(keyOf));
  const shouldBeIn = after.filter((seat) => !drawnKeys.has(keyOf(seat)));
  const shouldNotBeIn = before.filter((seat) => !nowKeys.has(keyOf(seat)));
  return shouldBeIn.length === 0 && shouldNotBeIn.length === 0
    ? { agrees: true }
    : { agrees: false, shouldBeIn, shouldNotBeIn };
}
