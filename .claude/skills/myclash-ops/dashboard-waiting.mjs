/**
 * What waits for a decision (ops dashboard spec, slice 7, rulings 1614-1620): the dashboard's
 * Decisions page and the "Decisions" section of the ops email. Every sentence is written here, once,
 * so the page and the email never disagree; `decisions.mjs` prints the email's lines.
 *
 * The door's `waiting` answer is numbers and dates only. A list with no number was not read: it is
 * named, and never reads as "nothing waits".
 */

const FAILED = Object.freeze({ read: 'failed' });
/** `LATE_AFTER_DAYS` of `waiting-work.service.ts`, held to it by a test: the clone has no build. */
export const LATE_AFTER_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const LEAGUE = 'You, or the League’s managers';
const QUEUE = { page: 'Review queue', path: '/admin/review-queue' };
const list = (id, one, many, place, who = 'You') => ({ id, one, many, ...place, who });

/** The nine lists where a person waits: their words, who can decide, and their console page. */
export const LISTS = Object.freeze([
  list('deletions', 'deletion request', 'deletion requests', QUEUE),
  list('exchangeEdits', 'Exchange correction', 'Exchange corrections', QUEUE),
  list('clubs', 'new club', 'new clubs', QUEUE),
  list(
    'leagueTournaments',
    'Tournament asking to join a League',
    'Tournaments asking to join a League',
    QUEUE,
    LEAGUE,
  ),
  list(
    'leagueMemberships',
    'organization asking to join a League',
    'organizations asking to join a League',
    QUEUE,
    LEAGUE,
  ),
  list('profileClaims', 'Fighter profile claim', 'Fighter profile claims', {
    page: 'Profile claims',
    path: '/admin/global-persons/pending-claims',
  }),
  list('penaltyRulesets', 'penalty ruleset to share', 'penalty rulesets to share', {
    page: 'Penalty rulesets',
    path: '/admin/rulesets/penalty',
  }),
  list('scoringRulesets', 'scoring ruleset to share', 'scoring rulesets to share', {
    page: 'Scoring rulesets',
    path: '/admin/rulesets/scoring',
  }),
  list(
    'safetyReports',
    'FightBook safety report',
    'FightBook safety reports',
    { page: 'Safety reports', path: '/admin/fightbook-flags' },
    'You, or the club’s admins',
  ),
]);
/** What the nightly scan found: nobody waits for it, so it is outside the number (ruling 1620). */
const FINDINGS = { id: 'dataFindings', path: '/admin/data-quality' };

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
const label = (words) => words[0].toUpperCase() + words.slice(1);

/** Full days from `since` to `at`; null for a date that is not one. */
function daysSince(since, at) {
  const ms = at - (typeof since === 'string' ? Date.parse(since) : Number.NaN);
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / DAY_MS)) : null;
}

/** "for 5 days", "for 1 day". Asked yesterday at noon and read at 6 is less than a day, not "today". */
const age = (days) =>
  days === 0 ? 'for less than a day' : `for ${days} ${days === 1 ? 'day' : 'days'}`;

/** ", the oldest for 5 days", ", for 5 days" for one alone, or nothing when no date was read. */
const oldest = (count, days) =>
  days === null ? '' : `, ${count === 1 ? '' : 'the oldest '}${age(days)}`;

/**
 * The snapshot's `waiting`: `{ read: 'failed' }`, or what the page shows. `site` is the console's
 * address. `count`, `days` and `late` are of the people who wait; the findings are apart.
 */
export function waitingPart(answer, site) {
  const at = Date.parse(isObject(answer) ? answer.generatedAt : '');
  if (!Number.isFinite(at) || !Array.isArray(answer.lists)) return FAILED;
  const given = new Map(answer.lists.filter(isObject).map((one) => [one.id, one]));
  const read = LISTS.map((one) => ({ ...one, count: whole(given.get(one.id)?.count) }));
  if (read.every((one) => one.count === null)) return FAILED;

  const rows = read
    .filter((one) => one.count > 0)
    .map(({ id, one, many, count, who, page, path }) => {
      const days = daysSince(given.get(id).oldest, at);
      const late = days !== null && days >= LATE_AFTER_DAYS;
      const words = `${count} ${count === 1 ? one : many}`;
      return { id, label: label(many), words, count, days, late, who, page, href: site + path };
    })
    // The longest wait first; a list whose dates were not read goes last.
    .sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
  const lates = rows.map((row) => whole(given.get(row.id).late));
  const findings = whole(given.get(FINDINGS.id)?.count);
  return {
    read: 'ok',
    generatedAt: answer.generatedAt,
    count: rows.reduce((sum, row) => sum + row.count, 0),
    days: rows[0]?.days ?? null,
    late: rows.some((row) => row.late),
    lateCount: lates.includes(null) ? null : lates.reduce((sum, n) => sum + n, 0),
    rows,
    findings,
    findingsHref: site + FINDINGS.path,
    empty: read.filter((one) => one.count === 0).map((one) => label(one.many)),
    // The lists of people alone: the findings are never in the number, so they never make it unsure.
    notRead: read.filter((one) => one.count === null).map((one) => label(one.many)),
  };
}

/** The page's first line. */
export function waitingHeadline(part) {
  if (part.read !== 'ok') return 'Not read';
  if (part.count === 0)
    return part.notRead.length > 0
      ? 'Nothing waits in the lists that were read'
      : 'Nothing waits for a decision';
  const wait = part.count === 1 ? '1 decision waits' : `${part.count} decisions wait`;
  return wait + oldest(part.count, part.days);
}

/** The findings' line, on the page and in the email; the caller leaves it out at 0. */
export const findingsWords = (part) =>
  part.findings === null ? 'Data findings: not read' : `Data findings to look at: ${part.findings}`;

/** The lines of the email's "Decisions" section, in every case at least one (ruling 1615). */
export function decisionLines(part) {
  if (part.read !== 'ok') return ['Not read.'];
  const lines =
    part.count > 0
      ? [
          `${part.count} ${part.count === 1 ? 'waits' : 'wait'}${oldest(part.count, part.days)}.`,
          `${part.rows.map((row) => row.words).join(', ')}.`,
        ]
      : [part.notRead.length > 0 ? 'Nothing waits in the lists that were read.' : 'Nothing waits.'];
  if (part.notRead.length > 0) lines.push(`Not read: ${part.notRead.join(', ')}.`);
  if (part.findings !== 0) lines.push(`${findingsWords(part)}.`);
  return lines;
}

const WAIT_LINE = /^\d+ waits?, (?:the oldest )?for (\d+) days?\.$/u;

/** Whether this line of the section says that somebody waited too long: the sender's orange. */
export function isLateLine(line) {
  return Number(WAIT_LINE.exec(line)?.[1] ?? 0) >= LATE_AFTER_DAYS;
}
