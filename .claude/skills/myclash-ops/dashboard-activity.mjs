/**
 * The dashboard's Activity page (ops dashboard spec, slice 6, rulings 1606-1613): how much MyClash is
 * used. The door's `activity` answer is already numbers only; here it is copied field by field, as
 * `dashboard-snapshot.mjs` does everywhere, so a field the door adds later never reaches the page.
 * A figure that is missing is null, which the page writes "not read": never 0, never a quiet week.
 */

const FAILED = Object.freeze({ read: 'failed' });
/** The page's cards, in their order. */
export const SERIES = Object.freeze([
  'registrations',
  'accounts',
  'organizations',
  'events',
  'tournaments',
  'matches',
  'exchanges',
]);
const TOTALS = ['organizations', 'events', 'tournaments', 'accounts', 'fighters'];
const WEEKS = 12;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
const amount = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const time = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);

const weeksOf = (v) =>
  Array.isArray(v) && v.length === WEEKS && v.every((n) => count(n) !== null) ? [...v] : null;
const spendOf = (v) => ({
  costEur: amount(v?.costEur),
  calls: count(v?.calls),
  failedCalls: count(v?.failedCalls),
});

/** The snapshot's `activity`: the door's figures, or `{ read: 'failed' }`. */
export function activityPart(answer) {
  if (!isObject(answer) || time(answer.generatedAt) === null) return FAILED;
  return {
    read: 'ok',
    generatedAt: answer.generatedAt,
    since: time(answer.since),
    weeks: Object.fromEntries(SERIES.map((id) => [id, weeksOf(answer.weeks?.[id])])),
    activePeople: count(answer.activePeople),
    announcements: {
      recipients: count(answer.announcements?.recipients),
      undelivered: count(answer.announcements?.undelivered),
    },
    ai: { platform: spendOf(answer.ai?.platform), others: spendOf(answer.ai?.others) },
    totals: Object.fromEntries(TOTALS.map((id) => [id, count(answer.totals?.[id])])),
  };
}
