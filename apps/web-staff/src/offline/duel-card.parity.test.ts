/**
 * One fixture through the server's key and the pad's (slice 6 B6, ruling 1244): the same card for
 * each offence. The server's side is its own composition, call for call (`cardKeysOf` in
 * `apps/api/src/modules/penalties/duel-ladder-read.ts`, `computeRulesetPenalty` and
 * `getExistingPenaltiesForScope` in `penalties.service.ts`): each card keyed by `fighterKeyOf` of
 * its stamp, the pair of its duel and the team's seats; priced by `computePenaltySanction` on
 * `duelLadder(priors, key)`. The pad's side holds every card in its queue, with no network.
 *
 * The cast of the server's `penalties.duel-ladder.test.ts`: Lyon picks Anna (1), Ben (2), Chloé
 * (3); Ben's first card comes from an old pad (no stamp).
 */
import {
  computePenaltySanction,
  DEFAULT_SCORING_CONFIG,
  type ExistingPenaltyForSanction,
  type PenaltyCard,
} from '@myclash/types';
import { duelLadder, duelPairOf, fighterKeyOf } from '@myclash/types/duels';
import type { SlotStamp } from '@myclash/types/lineups';
import { describe, expect, it } from 'vitest';
import {
  LEAVING,
  LYON,
  PARIS,
  POOL_DUELS,
  RULESET,
  pick,
  poolCards,
  queuedCard,
  stampOf,
} from './duel-cards.fixtures';
import { pendingRowsForMatch } from './pending-events';

const PICKS = [pick('anna', 1), pick('ben', 2), pick('chloe', 3)];

/** Lyon's offences, in the order they were given: the duel, and the stamp the tablet sent. */
const OFFENCES: { duel: number; stamp: SlotStamp | null }[] = [
  { duel: 1, stamp: stampOf('anna') },
  { duel: 2, stamp: null },
  { duel: 2, stamp: stampOf('ben') },
  { duel: 3, stamp: stampOf('chloe') },
  { duel: 3, stamp: stampOf('anna') },
  { duel: 3, stamp: stampOf('chloe') },
];

/** The server: each card in turn, from the stored cards before it. */
function serverCards(): PenaltyCard[] {
  const keyOf = (stamp: SlotStamp | null, duel: number) =>
    fighterKeyOf(stamp, duelPairOf(PICKS, LYON, duel), duel, {
      size: 3,
      rounds: POOL_DUELS.rounds,
    });
  const stored: ExistingPenaltyForSanction[] = [];
  return OFFENCES.map(({ duel, stamp }) => {
    const key = keyOf(stamp, duel);
    const { card } = computePenaltySanction(
      {
        groupNumber: LEAVING.group_number,
        refNumber: LEAVING.ref_number,
        shortName: LEAVING.short_name,
        description: LEAVING.description,
        sanctions: LEAVING.sanctions,
      },
      duelLadder(stored, key),
      key,
    );
    stored.push({
      sideId: LYON,
      groupNumber: LEAVING.group_number,
      card,
      source: 'ruleset',
      voided: false,
      fighterKey: key,
    });
    return card;
  });
}

/** The pad: every card in its queue, priced in queue order on no prior. */
function padCards(): PenaltyCard[] {
  const entries = OFFENCES.map(({ duel, stamp }) => queuedCard(duel, stamp ? { stamp } : {}));
  return pendingRowsForMatch({
    entries,
    config: DEFAULT_SCORING_CONFIG,
    scoringUnit: 'points',
    serverExchanges: [],
    serverPenalties: [],
    serverCorrections: [],
    serverProtests: [],
    pricing: { ruleset: RULESET, priors: { [LYON]: [], [PARIS]: [] } },
    duelCards: poolCards(PICKS),
  }).penalties.map((row) => row.card);
}

describe('the server’s card and the pad’s, offence by offence', () => {
  it('are the same card each time', () => {
    const server = serverCards();

    expect(server).toEqual(['yellow', 'yellow', 'red', 'yellow', 'red', 'red']);
    expect(padCards()).toEqual(server);
  });
});
