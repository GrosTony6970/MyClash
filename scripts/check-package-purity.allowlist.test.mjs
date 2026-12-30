import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ALLOWLIST_DOC, parseAllowlist } from './check-package-purity.mjs';

/**
 * The §7.3 table pinned as a set: every value the pad may run. Moved out of
 * `check-package-purity.test.mjs` (399 lines) when survivor joined it (slice 3b, S4).
 */

test('the real allowlist is exactly what the 7.3 table grants', () => {
  const allowed = parseAllowlist(readFileSync(ALLOWLIST_DOC, 'utf8'));

  // Pinned as a SET, not by spot-checks. A parser that over-reads still contains
  // computeAfterblowDeltas and still lacks evaluateFormula, so asserting only
  // those two would pass on a slice that swallowed the two tables below.
  //
  // Growing this list is meant to hurt: every name here is a rule the pad may
  // run locally, and the pad running a rule the server disagrees with is the
  // whole failure mode §7.3 exists to prevent. The clock and cap entries joined
  // when their duplicate copies in @myclash/types were folded into the one
  // implementation — the pad already ran that arithmetic, it just ran its own
  // copy of it. `winnerColorFrom` joined the same way: it is the ladder lifted
  // out of `resolveMatchWinner`, which the pad's end-of-clock overlay and the TV
  // endcard were already calling, so nothing new became reachable — the gate
  // simply started being able to see it. `pendingLevelStep` is the newest, and
  // it is a LOOKUP rather than a derivation: it reads which remedy a level bout
  // is waiting on out of config the pad already holds, so the pad can name it on
  // the button. The server still decides whether the remedy applies.
  // `timeIsFinished` joined it for the same reason and is the same shape: one
  // comparison against the phase limit the pad already renders the clock from,
  // so the button stays hidden until the End would be accepted rather than
  // offering a remedy the server answers with a 400.
  // `clockAfterPress` joined when the clock began to run on the tablet (the
  // offline bout, 2026-10-10): the pad folds the clock presses its queue still
  // holds by the function the server replays the bout's clock rows with. It
  // moves a clock, never a score, and the server still judges every press.
  // `getEffectiveMaxDoubles` joined for the doubles chip: the limit applies in a
  // pool and a Swiss round only, and the pad showed it on every bout. It is a
  // lookup in config the pad already holds.
  // `doublesLimitWipes` joined it: with no network the pad kept the score that the limit had
  // wiped, and went on adding to it. It reads that limit and one key of that same config.
  // `roundOutcome` and `seriesResult` joined when a best-of bout began to run on
  // the tablet with no network: the pad closes a round and a series by the
  // functions the server closes them with. They read a score the pad already
  // shows; they derive none, and the server decides when the two disagree.
  // `belowZero` joined for a bout that counts down with both fighters out of
  // points: the board stops at zero, and the pad says how far under each side
  // went by the scorer's own subtraction, beside `applyScoringDirection`.
  // `EDITION_2026_10` joined when a ruleset version began to keep the end
  // decision of its day: a constant the pad hands `roundOutcome` and
  // `pointCapWinnerColor`, so they decide as the server does. It computes nothing.
  // `isDecisionEdition` joined when the pad began to read each bout's own edition:
  // the server checks nothing on the pad's side, and a name it does not know
  // would throw in a decider, so the pad checks it where it comes in.
  // `survivorRefusal` joined with survivor (slice 3b): the server refuses an illegal survivor
  // format on save, and `swapRuleRefusal` in `@myclash/types/team-swap` asks it, so the pad treats
  // a refused rule as no rule. It reads the format; it derives no score.
  // `survivorInForce` and `pointsTaken` joined for survivor's tally on the pad (slice 3b, S5): the
  // scorer asks the same two on the same hits and ends the bout `team_out` on them. The pad counts
  // the points each Slot took on the hits it shows; the server decides.
  // `teamIsOut` joined for survivor's End and cue on the pad (slice 3b, S6): the scorer ends the
  // bout `team_out` on it. `roundOutcome` cannot say who is out (both out level plays on).
  // `survivorTimeLeft` joined when the closing review of 3b found survivor's End wait written
  // twice, once in the API and once on the pad: one comparison against the phase limit, where
  // "no limit" is time left (rulings 1289, 1290). The server refuses the End on it.
  // `bestOfPlan` joined when `seriesResult` began to take a plan (slice 6, series of duels): the
  // pad asks it of the best-of count it already holds, as the server does. It reads; it derives
  // no score.
  // `closedByTheOfficial` joined when "Duel lost" began to close a round (slice 6, call 12): the
  // pad never reopens a round the server never reopens, by the server's own test of its end
  // reason. It reads; it derives no score.
  // `seriesPlan` and `runsRounds` joined when the pad and the screens began to read a bout's
  // series of duels (slice 6b): the server reads the same plan; they read, they derive no score.
  // `chainAllowsLevelEnd` joined when "Who fights?" began to offer "Nobody for either team" in the
  // extra duel only where the server takes it (slice 6b, call 31): its own test of a level end.
  assert.deepEqual([...allowed].sort(), [
    'EDITION_2026_10',
    'applyScoringDirection',
    'belowZero',
    'bestOfPlan',
    'chainAllowsLevelEnd',
    'clockAfterPress',
    'closedByTheOfficial',
    'computeAfterblowDeltas',
    'computePenaltySanction',
    'displayClockMs',
    'doublesLimitWipes',
    'effectiveTimeLimitSeconds',
    'exchangeDeltas',
    'extraTimeAdjustmentMs',
    'getEffectiveMaxDoubles',
    'getEffectiveVenuesPerRound',
    'isDecisionEdition',
    'penaltyScoreDelta',
    'pendingLevelStep',
    'pointCapWinnerColor',
    'pointsTaken',
    'resolveEntryCard',
    'roundOutcome',
    'runsRounds',
    'seriesPlan',
    'seriesResult',
    'survivorInForce',
    'survivorRefusal',
    'survivorTimeLeft',
    'teamIsOut',
    'timeIsFinished',
    'winnerColorFrom',
  ]);
  assert.equal(allowed.has('evaluateFormula'), false, 'the pad must never derive a score');
});
