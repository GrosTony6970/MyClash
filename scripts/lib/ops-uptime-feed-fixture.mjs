/**
 * An UptimeRobot status page's JSON feed as it answers (probe of 2026-12-17, ops dashboard spec
 * slice 3c), with made-up monitors: the operator's never reach the repo. Shared by the feed's test
 * and the Uptime page's test.
 */

/** 90 days from 2026-09-19, each 100 % but the ones `below` names (`{ 'YYYY-MM-DD': '99.5' }`). */
export const feedDays = (below = {}) =>
  Array.from({ length: 90 }, (_, i) => {
    const date = new Date(Date.UTC(2026, 8, 19 + i)).toISOString().slice(0, 10);
    const ratio = below[date] ?? '100.000';
    return { date, ratio, label: 'excellent', color: ratio === '100.000' ? 'green' : 'blue' };
  });

/** The feed: one monitor up with one day below 100 %, one down that was never down before. */
export function uptimeFeed() {
  const monitor = (name, extra = {}) => ({
    monitorId: 800000001,
    createdAt: '2026-05-13 08:22:31',
    statusClass: 'success',
    name,
    url: 'https://example.org/private-path',
    type: 'HTTP(s)',
    groupId: 0,
    groupName: 'Monitors (default)',
    dailyRatios: feedDays(),
    '30dRatio': { ratio: '100.000', label: 'excellent', color: 'green' },
    '90dRatio': { ratio: '99.988', label: 'excellent', color: 'green' },
    ratio: { ratio: '100.000', label: 'excellent', color: 'green' },
    hasIncidentComments: false,
    lastDowntime: { date: '2026-10-06 04:19:20', duration: 304, reason: 'Incident detected' },
    ...extra,
  });
  const monitors = [
    monitor('example-one.test', { dailyRatios: feedDays({ '2026-10-06': '99.648' }) }),
    monitor('example-two.test', { statusClass: 'danger', lastDowntime: null }),
  ];
  return {
    status: 'ok',
    data: monitors,
    psp: { monitors, totalMonitors: 2, perPage: 30, timezone: '+00:00', secretField: 'psp' },
    statistics: {
      latest_downtime: null,
      counts: { up: 1, down: 1, paused: 0, total: 2 },
      count_result: 'All Clear',
    },
    days: feedDays().map((d) => d.date),
  };
}
