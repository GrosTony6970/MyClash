/**
 * The door's `traffic` answer for the tests of the ops dashboard's Web traffic page (slice 8): the
 * mockup's week. Read on Sunday 20 December 2026 at 06:05 in Paris; an Event on Saturday, whose hour of
 * 10:00 had 9,000 requests and a strain of 12 minutes that nobody was told of.
 */

export const READ_AT = '2026-12-20T05:05:00.000Z';
const HOUR = 3_600_000;
export const PEAK = '2026-12-19T09:00:00.000Z';
const LAST = Date.parse('2026-12-20T05:00:00.000Z');
export const hourAgo = (hours) => new Date(LAST - hours * HOUR).toISOString();

const none = () => ({ requests: 0, gets: 0, slow: 0, errors: 0 });
/** An hour's requests by site: half on the public site, a third on the API. */
export const sitesOf = (requests, { slow = 0, errors = 0 } = {}) => {
  const api = Math.floor(requests / 3);
  const pages = requests - api;
  return {
    public: { requests: pages, gets: pages, slow, errors },
    api: { requests: api, gets: api, slow: 0, errors: 0 },
    admin: none(),
    staff: none(),
    marketing: none(),
    other: none(),
  };
};
const hourOf = (hour) => ({
  hour,
  read: 60,
  marked: 0,
  cpu: 12,
  memory: 40,
  nearest: { service: 'web-public', percent: 20, processors: 1 },
  sites: sitesOf(600),
});
const dayOf = (day, more = {}) => ({
  day,
  read: 1440,
  requests: 14_400,
  gets: 14_400,
  slow: 14,
  errors: 0,
  peakHour: `${day}T09:00:00.000Z`,
  peakRequests: 900,
  cpu: 15,
  memory: 41,
  ...more,
});
export const STRAIN = {
  from: '2026-12-19T09:21:00.000Z',
  to: '2026-12-19T09:33:00.000Z',
  minutes: 12,
  reasons: ['processor'],
  told: false,
};

/** The week, with `change(answer)` applied to it. */
export function trafficAnswer(change = () => {}) {
  const answer = {
    generatedAt: READ_AT,
    read: 'ok',
    since: '2026-11-01T10:00:00.000Z',
    hours: Array.from({ length: 180 }, (_, i) => hourOf(hourAgo(179 - i))),
    days: [
      dayOf('2026-11-14', { peakRequests: 4100, peakHour: '2026-11-14T13:00:00.000Z', cpu: 38 }),
      dayOf('2026-12-18'),
      dayOf('2026-12-19', {
        requests: 90_400,
        slow: 900,
        gets: 90_400,
        errors: 14,
        peakRequests: 9000,
        cpu: 91,
        memory: 58,
      }),
      dayOf('2026-12-20', {
        requests: 3_000,
        gets: 3_000,
        slow: 0,
        peakRequests: 600,
        peakHour: '2026-12-20T01:00:00.000Z',
      }),
    ],
    strains: [{ ...STRAIN }],
  };
  Object.assign(
    answer.hours.find((row) => row.hour === PEAK),
    { cpu: 91, memory: 58, sites: sitesOf(9000, { slow: 450, errors: 3 }) },
  );
  change(answer);
  return answer;
}
/** The same week with no strain in it. */
export const calmAnswer = (change = () => {}) =>
  trafficAnswer((answer) => {
    answer.strains = [];
    change(answer);
  });
