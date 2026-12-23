/**
 * The agent door's `waiting` answer for the ops dashboard's tests (slice 7): ten lists, read on
 * 23 December at 06:05 in Paris. Every number is invented.
 */
export const WAITING_AT = '2026-12-23T05:05:00.000Z';
const DAY_MS = 24 * 60 * 60 * 1000;
/** The date that is `days` (and `ms`) before the read. */
export const daysAgo = (days, ms = 0) =>
  new Date(Date.parse(WAITING_AT) - days * DAY_MS - ms).toISOString();

const IDS = [
  'deletions',
  'exchangeEdits',
  'clubs',
  'leagueTournaments',
  'leagueMemberships',
  'profileClaims',
  'penaltyRulesets',
  'scoringRulesets',
  'safetyReports',
  'dataFindings',
];

/**
 * The answer with these lists filled, the others empty: `{ clubs: [count, days, late] }`, or `null`
 * for a list that was not read.
 */
export const waitingAnswer = (filled = {}) => ({
  generatedAt: WAITING_AT,
  lists: IDS.map((id) => {
    if (!(id in filled))
      return { id, count: 0, oldest: null, late: id === 'dataFindings' ? null : 0 };
    if (filled[id] === null) return { id, count: null, oldest: null, late: null };
    const [count, days, late = 0] = filled[id];
    return { id, count, oldest: days === undefined ? null : daysAgo(days, 60_000), late };
  }),
});

/** The mockup's morning: four people wait, Marie's claim for 5 days; the scan left 18 findings. */
export const WAITING = waitingAnswer({
  clubs: [1, 0],
  profileClaims: [2, 5, 1],
  safetyReports: [1, 4, 1],
  dataFindings: [18, undefined, null],
});
