/**
 * The agent door's `server` answer for the ops dashboard's tests (slice 9): the mockup's morning, a
 * restart that waits for 9 days and Docker for 3. Every number, account and address is invented.
 */
export const SERVER_AT = '2026-12-23T05:05:00.000Z';
const HOUR = 3_600_000;
export const hoursAgo = (hours) => new Date(Date.parse(SERVER_AT) - hours * HOUR).toISOString();
export const daysAgo = (days) => hoursAgo(days * 24);

/** The server's own installer ran yesterday morning, as every day. */
const RAN = hoursAgo(23);
export const update = (name, kind, days) => ({ name, kind, since: daysAgo(days) });
export const ANN = {
  account: 'ann',
  how: 'listed key',
  known: true,
  told: false,
  count: 4,
  last: hoursAgo(32),
  from: '203.0.x.x',
};
export const MALLORY = {
  account: 'mallory',
  how: 'password',
  known: false,
  told: false,
  count: 1,
  last: hoursAgo(2),
  from: '198.51.x.x',
};

/** The answer, with `change` applied to a copy. */
export const serverAnswer = (change = () => {}) => {
  const answer = {
    generatedAt: SERVER_AT,
    state: {
      read: 'ok',
      machine: {
        load: [0.5, 0.4, 0.3],
        cpuPercent: 12,
        cpuCount: 4,
        memoryTotalBytes: 8_100_000_000,
        memoryAvailableBytes: 4_800_000_000,
        bootedAt: daysAgo(7),
      },
      restart: { read: 'ok', needed: true, since: daysAgo(9) },
      updates: {
        read: 'ok',
        packages: [update('docker-ce', 'docker', 3), update('docker-ce-cli', 'docker', 2)],
        refreshedAt: hoursAgo(1),
        installerRanAt: RAN,
      },
    },
    logins: {
      read: 'ok',
      listSet: true,
      listUnreadable: 0,
      since: daysAgo(7),
      rows: [ANN],
      failures: 1240,
      bans: 37,
    },
  };
  change(answer);
  return answer;
};
/** Nothing waits and nobody strange came: most mornings. */
export const quietAnswer = (change = () => {}) =>
  serverAnswer((answer) => {
    answer.state.restart = { read: 'ok', needed: false, since: null };
    answer.state.updates.packages = [];
    change(answer);
  });
