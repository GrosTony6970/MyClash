import { MATCH_HELD_BY_FORFEIT_CODE } from '@myclash/types/match-held-by-forfeit';

/**
 * Why the server holds back a score correction the tablet sent late (ruling 2054), by its code. Read
 * before the shared words, which speak of a hit entered again by hand.
 */
export const HELD_CORRECTION = new Map([
  ['correction_later_bout_fought', 'scoring.quarantine.correctionLaterBout'],
  [MATCH_HELD_BY_FORFEIT_CODE, 'scoring.quarantine.correctionRecordHolds'],
]);
