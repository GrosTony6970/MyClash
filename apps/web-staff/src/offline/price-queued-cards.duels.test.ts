/**
 * The pad prices a queued team card of a series of duels for its Fighter (slice 6 B6, ruling 1244;
 * calls 17, 18), as the server does: from the server's priors of the same key, then the cards the
 * tablet holds before it, in queue order. A card with no stamp counts for its duel's pair (its
 * round on the tablet and the line-up rows). A relay team counts as one (ruling 976).
 *
 * Every case below is priced with no network: the queue and the last priors read are all the pad
 * has. Each fixture is one where a count per team answers differently.
 */
import 'fake-indexeddb/auto';
import { DEFAULT_SCORING_CONFIG, type ExistingPenaltyForSanction } from '@myclash/types';
import { duelLadder } from '@myclash/types/duels';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, type OutboxEntry } from './db';
import {
  LEAVING,
  LYON,
  PARIS,
  RULESET,
  pick,
  poolCards,
  prior,
  queuedCard,
  stampOf,
} from './duel-cards.fixtures';
import { cardKeyNow, type DuelCards } from './duel-card-key';
import { pendingRowsForMatch } from './pending-events';
import { start } from './pad-series.fixtures';
import { openDuelOf, openRoundFor } from './queued-context';
import { resolveEntryCard } from './resolve-entry-card';

function priced(
  entries: OutboxEntry[],
  priors: Record<string, ExistingPenaltyForSanction[]>,
  duelCards: DuelCards | null,
) {
  return pendingRowsForMatch({
    entries,
    config: DEFAULT_SCORING_CONFIG,
    scoringUnit: 'points',
    serverExchanges: [],
    serverPenalties: [],
    serverCorrections: [],
    serverProtests: [],
    pricing: { ruleset: RULESET, priors },
    duelCards,
  });
}
const cards = (answer: ReturnType<typeof priced>) => answer.penalties.map((row) => row.card);

/** Anna's yellow in duel 1, as the server sends it back: keyed `slot:slot-anna`. */
const ANNA_IN_DUEL_1 = { [LYON]: [prior('slot:slot-anna')], [PARIS]: [] };
const PICKS = [pick('anna', 1), pick('ben', 2)];

describe('a queued card of a series of duels counts for its Fighter', () => {
  it('Ben’s offence in duel 2 after Anna’s in duel 1 is his first: a yellow', () => {
    const ben = queuedCard(2, { stamp: stampOf('ben') });

    const answer = priced([ben], ANNA_IN_DUEL_1, poolCards(PICKS));

    expect(cards(answer)).toEqual(['yellow']);
    expect(answer.cardKeys).toEqual({ [ben.clientUuid]: 'slot:slot-ben' });
    // Counted per team, it is Lyon's second: a red.
    expect(cards(priced([ben], ANNA_IN_DUEL_1, null))).toEqual(['red']);
  });

  it('Ben’s second offence queued behind it is his second: a red', () => {
    const answer = priced(
      [queuedCard(2, { stamp: stampOf('ben') }), queuedCard(2, { stamp: stampOf('ben') })],
      ANNA_IN_DUEL_1,
      poolCards(PICKS),
    );

    expect(cards(answer)).toEqual(['yellow', 'red']);
    expect(answer.penalties.map((row) => row.score_delta)).toEqual([0, -1]);
  });

  it('a card with no stamp counts for its duel’s pair: Ben in duel 2', () => {
    const bensFirst = { [LYON]: [prior('slot:slot-anna'), prior('slot:slot-ben')], [PARIS]: [] };
    const old = queuedCard(2);

    const answer = priced([old], bensFirst, poolCards(PICKS));

    expect(cards(answer)).toEqual(['red']);
    expect(answer.cardKeys).toEqual({ [old.clientUuid]: 'slot:slot-ben' });
  });

  it('a card with no stamp in a duel that has no pick yet is its seat’s: seat 3 in duel 3', () => {
    const old = queuedCard(3);

    const answer = priced([old], ANNA_IN_DUEL_1, poolCards(PICKS));

    expect(answer.cardKeys).toEqual({ [old.clientUuid]: 'seat:3' });
    expect(cards(answer)).toEqual(['yellow']);
  });

  it('a card in a duel queued behind "Start duel 2" is of duel 2, by the queue’s round', () => {
    const old = queuedCard(1, { round: undefined });

    const answer = priced([start(2), old], ANNA_IN_DUEL_1, poolCards(PICKS));

    expect(answer.cardKeys).toEqual({ [old.clientUuid]: 'slot:slot-ben' });
    expect(cards(answer)).toEqual(['yellow']);
  });

  it('a card whose duel the tablet does not know is not priced (it says so)', () => {
    const lost = queuedCard(1, { round: undefined });

    const answer = priced([lost], ANNA_IN_DUEL_1, poolCards(PICKS));

    expect(answer.unpricedCardUuids).toEqual([lost.clientUuid]);
    expect(answer.cardKeys).toEqual({});
  });

  it('an old API (priors with no key) counts for nobody, as the server’s ladder does', () => {
    const unkeyed = { [LYON]: [{ ...prior('x'), fighterKey: undefined }], [PARIS]: [] };

    const answer = priced([queuedCard(1, { stamp: stampOf('anna') })], unkeyed, poolCards(PICKS));

    expect(cards(answer)).toEqual(['yellow']);
  });
});

describe('Lille: three seats, no names, a bracket of 4 duels', () => {
  const LILLE: DuelCards = {
    plan: { rounds: 4, fightAll: false, extra: true, duels: true },
    union: [],
    sizes: { [LYON]: 3 },
  };

  it('a card with no stamp in duel 4 is keyed duel:4 and is a first, after seat 3’s', () => {
    const seat3 = { [LYON]: [prior('seat:3')], [PARIS]: [] };
    const fourth = queuedCard(4);

    const answer = priced([fourth], seat3, LILLE);

    expect(answer.cardKeys).toEqual({ [fourth.clientUuid]: 'duel:4' });
    expect(cards(answer)).toEqual(['yellow']);
  });

  it('two nameless teams both have a seat 2: each counts its own', () => {
    const lille = { [LYON]: [prior('seat:2')], [PARIS]: [] };
    const paris = queuedCard(2, { teamId: PARIS, stamp: { teamSlotId: null, position: 2 } });
    const both = { ...LILLE, sizes: { [LYON]: 3, [PARIS]: 3 } };

    expect(cards(priced([paris], lille, both))).toEqual(['yellow']);
  });

  // Review B6, Minor 1: a nameless team writes no pick, so the button's duel is the open duel of
  // the queue alone. Server round 2, "Start duel 3" queued: seat 3's first card, not seat 2's red.
  it('the button after a queued "Start duel 3" counts seat 3, not seat 2', () => {
    const key = cardKeyNow(LYON, LILLE, { currentRound: 2, queued: [start(3)] });

    expect(key).toBe('seat:3');
    expect(resolveEntryCard(LEAVING, key, duelLadder([prior('seat:2')], key))).toBe('yellow');
  });

  it('a roster not read reads the plan’s regular duels as its seats: duel 4 is seat 4', () => {
    const fourth = queuedCard(4);

    const answer = priced([fourth], { [LYON]: [], [PARIS]: [] }, { ...LILLE, sizes: {} });

    expect(answer.cardKeys).toEqual({ [fourth.clientUuid]: 'seat:4' });
  });
});

describe('a relay team counts as one (ruling 976)', () => {
  it('Anna then Ben: the team’s second, and no key', () => {
    const answer = priced(
      [queuedCard(1, { stamp: stampOf('anna') }), queuedCard(2, { stamp: stampOf('ben') })],
      { [LYON]: [], [PARIS]: [] },
      null,
    );

    expect(cards(answer)).toEqual(['yellow', 'red']);
    expect(answer.cardKeys).toEqual({});
  });
});

// Review B6, Minor 3: the duels reach the pricer by one door, beside `pricing`; inside it they
// would be dropped without a word, so the type refuses them there.
describe('the duels’ one door', () => {
  it('`pricing` carries no duels', () => {
    const answer = pendingRowsForMatch({
      entries: [],
      config: DEFAULT_SCORING_CONFIG,
      scoringUnit: 'points',
      serverExchanges: [],
      serverPenalties: [],
      serverCorrections: [],
      serverProtests: [],
      // @ts-expect-error `duelCards` is an argument of its own, not a field of `pricing`.
      pricing: { ruleset: RULESET, priors: {}, duelCards: null },
    });

    expect(answer.cardKeys).toEqual({});
  });
});

describe('one rule for the open duel: the write’s and the button’s', () => {
  beforeEach(async () => {
    await db.outbox.clear();
  });

  it('a queued "Start duel 3" after the server’s round 2: both answer duel 3', async () => {
    const advance = start(3);
    await db.outbox.add(advance);

    expect(await openRoundFor({ matchId: advance.matchId, round: 2 })).toBe(3);
    expect(openDuelOf(2, [advance])).toBe(3);
    expect(openDuelOf(2, [])).toBe(2);
  });
});
