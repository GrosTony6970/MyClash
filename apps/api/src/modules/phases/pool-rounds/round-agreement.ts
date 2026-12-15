import type { PoolRoundAgreement } from '@myclash/types/tournament-format';

/**
 * Whether a drawn round still holds who goes on now (S2 part 2, Task 11; spec call 5): a result of
 * round 1 corrected after the draw moves nobody by itself, and the Pools page says the round no
 * longer agrees and offers a new draw. Sets of names, never times: round 1 reopened and ended the
 * same says nothing (Review Focus 2). `goingOn` is who goes on now, read with the stored pick and
 * with the Fighters of the draw who went out since counted as in (ruling 1349's rule for the
 * bracket); null when that cannot be said any more (the stored pick no longer fits a tie).
 */
export function roundAgreement(
  field: readonly string[],
  goingOn: readonly string[] | null,
): PoolRoundAgreement {
  if (goingOn === null) return { agrees: false, shouldBeIn: [], shouldNotBeIn: [] };
  const drawn = new Set(field);
  const now = new Set(goingOn);
  const shouldBeIn = goingOn.filter((id) => !drawn.has(id));
  const shouldNotBeIn = field.filter((id) => !now.has(id));
  return shouldBeIn.length === 0 && shouldNotBeIn.length === 0
    ? { agrees: true }
    : { agrees: false, shouldBeIn, shouldNotBeIn };
}
