/**
 * The standings of `scripts/e2e-server-api-stub.mjs`: `dagger-ranked`, a Tournament of `test-event`
 * with one Pool of four and a cut line under its second place. The page draws both tables from these
 * answers, and `tests/a11y/motion-standings.spec.ts` answers the browser's own reads with the same
 * builders, in another order. A path it does not know gets no answer (`null`).
 */

export const RANKED_TOURNAMENT_ID = 'ev-test-dagger-ranked';

export const RANKED_POOL = {
  id: 'pool-ranked',
  name: 'Pool 1',
  round: 1,
  members: [],
  standings: [],
};

const FIGHTERS = {
  ada: 'Ada Lovelace',
  mary: 'Mary Somerville',
  grace: 'Grace Hopper',
  emmy: 'Emmy Noether',
};

/** The order that the server draws. */
export const SERVER_ORDER = ['ada', 'mary', 'grace', 'emmy'];

const CUT = {
  round: 1,
  final: false,
  lines: [{ into: 'next', from: 'all', lastRank: 2, poolPlaces: { whole: 2, shared: null } }],
};

/** One row for each id, best first. The figures belong to the place, not to the Fighter. */
const rowsOf = (order) =>
  order.map((entrantId, index) => ({
    entrantId,
    rank: index + 1,
    kind: 'individual',
    displayName: FIGHTERS[entrantId],
    club: null,
    colour: null,
    logoUrl: null,
    outStatus: null,
    decidingTiebreak: null,
    stats: {
      W: 3 - index,
      L: index,
      D: 0,
      ptsScored: 15,
      ptsConceded: 9,
      doubles: 0,
      score: 4 - index,
    },
  }));

/** `pool-standings?mode=overall` */
export const overallStandings = (order) => ({
  rulesetCode: 'TF_v1',
  rulesetVersion: '1.0.0',
  columns: [
    { key: 'score', label: 'Score', type: 'number', decimals: 2 },
    { key: 'W', label: 'W', type: 'number' },
  ],
  rows: rowsOf(order),
  cut: CUT,
});

/** `pool-standings?mode=by-pool` */
export const poolStandings = (order) => ({
  pools: [{ poolId: RANKED_POOL.id, poolName: RANKED_POOL.name, round: 1, rows: rowsOf(order) }],
  cut: CUT,
});

/** `parts` is what follows `/api/v1/`: `['tournaments', id, 'pool-standings']`. */
export function standingsAnswer(parts, url) {
  if (parts.join('/') !== `tournaments/${RANKED_TOURNAMENT_ID}/pool-standings`) return null;
  const byPool = new URLSearchParams(url.split('?')[1]).get('mode') === 'by-pool';
  return { status: 200, json: (byPool ? poolStandings : overallStandings)(SERVER_ORDER) };
}
