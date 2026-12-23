/**
 * Check 28 of the RLS probe (`scripts/db-rls-probe.mjs`): who may call `platform_activity`, and what
 * it counts (migration 0349, operator rulings 1606 to 1613).
 *
 * The function reads `auth.users` and `auth.sessions` with its owner's rights, so it is closed to
 * the web roles. It is `plpgsql`, whose body Postgres reads only when it runs: a wrong column passes
 * every replay, and only a call finds it.
 *
 * The figures are read before and after this check's own rows, at a clock years after every other
 * seeded row, so only these rows are in the 12 weeks and the totals are compared by their growth.
 */

const NOW = '2031-03-20T05:05:00.000Z';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms) => new Date(Date.parse(NOW) - ms).toISOString();
const TODAY = at(HOUR);
const LAST_WEEK = at(8 * DAY);

const id = (n) => `ac710000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CLUB = 'aaaaaaaa-0000-4000-8000-000000000001';
const PERSON = { fighter: id(1), other: id(2) };
const DEPLOY_ORG = id(10);
const NEW_ORG = id(11);
/** By name: the organization, the kind, and whether its rows count. */
const EVENTS = {
  standard: { n: 20, organization: CLUB, kind: 'standard' },
  club: { n: 21, organization: CLUB, kind: 'club' },
  test: { n: 22, organization: CLUB, kind: 'test' },
  deploy: { n: 23, organization: DEPLOY_ORG, kind: 'standard' },
};
const ACCOUNTS = {
  // The oldest account of the database, and one a deploy made: it dates the page, and counts nowhere.
  deployOwner: { id: id(30), created: '2019-05-01T10:00:00.000Z', signedIn: TODAY },
  platform: { id: id(31), created: TODAY, signedIn: TODAY },
  agent: { id: id(32), created: TODAY, signedIn: TODAY },
  // Signed in long ago, and used an open session yesterday, on two devices: one active person.
  returning: { id: id(33), created: LAST_WEEK, signedIn: at(20 * DAY) },
  signedInOnly: { id: id(34), created: TODAY, signedIn: at(6 * DAY) },
  // One hour past the 7 days, by both dates.
  gone: { id: id(35), created: at(83 * DAY), signedIn: at(7 * DAY + HOUR) },
};

const ROLLBACK = new Error('rollback');

/** Runs `read` in a savepoint that is always rolled back: its answer, or its error. */
async function attempt(tx, read) {
  const answer = { value: null, failure: null };
  try {
    await tx.savepoint(async (sp) => {
      try {
        answer.value = await read(sp);
      } catch (error) {
        answer.failure = error;
      }
      throw ROLLBACK;
    });
  } catch (error) {
    if (error !== ROLLBACK) throw error;
  }
  return answer;
}

const call = async (sp) => {
  const [row] = await sp`SELECT public.platform_activity(${NOW}::timestamptz) AS answer`;
  return row.answer;
};

async function seedAccounts(sp) {
  for (const account of Object.values(ACCOUNTS)) {
    await sp`INSERT INTO auth.users (id, email, created_at, last_sign_in_at)
      VALUES (${account.id}, ${`${account.id}@example.test`}, ${account.created}, ${account.signedIn})`;
  }
  await sp`INSERT INTO platform_roles (user_id, role) VALUES (${ACCOUNTS.platform.id}, 'platform_viewer')`;
  await sp`INSERT INTO agent_keys (user_id, label, token_hash)
    VALUES (${ACCOUNTS.agent.id}, 'probe', 'platform-activity-probe')`;
  // GoTrue writes `refreshed_at` in UTC with no zone, and leaves it null until the first renewal.
  const sessions = [
    [id(40), ACCOUNTS.returning.id, at(DAY).slice(0, 19)],
    [id(41), ACCOUNTS.returning.id, at(2 * DAY).slice(0, 19)],
    [id(42), ACCOUNTS.signedInOnly.id, null],
    [id(43), ACCOUNTS.gone.id, at(7 * DAY + HOUR).slice(0, 19)],
  ];
  for (const [sessionId, user, refreshed] of sessions) {
    await sp`INSERT INTO auth.sessions (id, user_id, refreshed_at)
      VALUES (${sessionId}, ${user}, ${refreshed}::timestamp)`;
  }
}

/** One bout of the Event's phase: ended when given, with one Exchange per entry of `exchanges`. */
async function seedBout(sp, n, event, { status = 'completed', ended = TODAY, exchanges = [] }) {
  await sp`INSERT INTO matches (id, phase_id, match_rules_id, status, ended_at)
    VALUES (${id(n)}, ${id(event.n + 200)}, ${id(event.n + 300)}, ${status}, ${ended})`;
  for (const [i, exchange] of exchanges.entries()) {
    const key = id(n * 100 + i);
    // The tablet's own clock says 2001: only the server's date counts.
    await sp`INSERT INTO exchanges
        (id, client_uuid, match_id, sequence, type, occurred_at, recorded_at, voided)
      VALUES (${key}, ${key}, ${id(n)}, ${i + 1}, 'double', '2001-01-01T00:00:00Z',
        ${exchange.at ?? ended}, ${exchange.voided ?? false})`;
  }
}

async function seedEvent(sp, event) {
  const tournament = id(event.n + 100);
  await sp`INSERT INTO events (id, organization_id, slug, name, start_date, end_date, event_kind, created_at)
    VALUES (${id(event.n)}, ${event.organization}, ${`activity-${event.n}`}, 'Probe', '2031-03-20',
      '2031-03-20', ${event.kind}, ${TODAY})`;
  await sp`INSERT INTO tournaments (id, event_id, slug, name, created_at)
    VALUES (${tournament}, ${id(event.n)}, 'ls', 'LS', ${TODAY})`;
  await sp`INSERT INTO phases (id, tournament_id, type) VALUES (${id(event.n + 200)}, ${tournament}, 'pool')`;
  await sp`INSERT INTO match_rules
      (id, tournament_id, ruleset_code, ruleset_version, ruleset_config, scoring_config_json, digest)
    VALUES (${id(event.n + 300)}, ${tournament}, 'TF_v1', '1.1.0', '{}', '{}', ${`activity-${event.n}`})`;
  const person = id(event.n + 400);
  await sp`INSERT INTO persons (id, event_id, given_name, family_name)
    VALUES (${person}, ${id(event.n)}, 'Probe', 'Fighter')`;
  await sp`INSERT INTO registrations (tournament_id, person_id, created_at)
    VALUES (${tournament}, ${person}, ${TODAY})`;
  await seedBout(sp, event.n + 500, event, { exchanges: [{}] });
  const broadcast = id(event.n + 600);
  await sp`INSERT INTO event_broadcast_notifications
      (id, event_id, actor_user_id, severity, target_type, title, body)
    VALUES (${broadcast}, ${id(event.n)}, ${ACCOUNTS.returning.id}, 'info', 'all', 'Probe', 'Probe')`;
  await sp`INSERT INTO event_broadcast_recipients (broadcast_id, delivery_status, created_at) VALUES
    (${broadcast}, 'failed', ${TODAY}), (${broadcast}, 'delivered', ${TODAY}),
    (${broadcast}, 'queued', ${TODAY}),
    (${broadcast}, 'failed', ${LAST_WEEK})`;
}

/** The edges of a week, on registrations of the standard Event: one row per date. */
async function seedEdges(sp) {
  const dates = [at(0), at(-HOUR), at(7 * DAY - 1), at(7 * DAY), at(84 * DAY - 1), at(84 * DAY)];
  for (const [i, created] of dates.entries()) {
    const person = id(700 + i);
    await sp`INSERT INTO persons (id, event_id, given_name, family_name)
      VALUES (${person}, ${id(EVENTS.standard.n)}, 'Probe', ${`Edge ${i}`})`;
    await sp`INSERT INTO registrations (tournament_id, person_id, status, out_since, created_at)
      VALUES (${id(EVENTS.standard.n + 100)}, ${person}, 'withdrawn', ${created}, ${created})`;
  }
}

async function seedAi(sp) {
  const call = { feature: 'probe', provider: 'anthropic', model: 'probe' };
  const platform = { ...call, actor_user_id: null, created_at: TODAY };
  const rows = [
    ['platform_ai_usage_log', { ...platform, cost_eur: 1.25, status: 'done' }],
    ['platform_ai_usage_log', { ...platform, cost_eur: 0.5, status: 'failed' }],
    [
      'platform_ai_usage_log',
      { ...platform, cost_eur: 9, status: 'done', created_at: at(31 * DAY) },
    ],
    [
      'fighter_ai_usage_log',
      { ...call, global_person_id: id(3), created_at: TODAY, cost_eur: 0.2, status: 'done' },
    ],
    // A test Event's call: the euros are real.
    [
      'ai_usage_log',
      {
        ...call,
        event_id: id(EVENTS.test.n),
        organization_id: CLUB,
        called_at: TODAY,
        cost_eur: 0.3,
        status: 'done',
      },
    ],
  ];
  for (const [table, row] of rows) await sp`INSERT INTO ${sp(table)} ${sp(row)}`;
}

async function seed(sp) {
  await seedAccounts(sp);
  await sp`INSERT INTO organizations (id, slug, name, made_by_deploy, created_by_user_id, created_at) VALUES
    (${DEPLOY_ORG}, 'activity-deploy', 'Deploy', true, ${ACCOUNTS.deployOwner.id}, ${TODAY}),
    (${NEW_ORG}, 'activity-new', 'New', false, null, ${LAST_WEEK})`;
  for (const event of Object.values(EVENTS)) await seedEvent(sp, event);
  await seedEdges(sp);
  const { standard } = EVENTS;
  // The Fighter of 7 days ago enters a second Tournament today: one Fighter, counted once, then.
  await sp`INSERT INTO tournaments (id, event_id, slug, name, created_at)
    VALUES (${id(900)}, ${id(standard.n)}, 'sabre', 'Sabre', ${LAST_WEEK})`;
  await sp`INSERT INTO registrations (tournament_id, person_id, created_at)
    VALUES (${id(900)}, ${id(703)}, ${TODAY})`;
  // Closed by a forfeit before any Exchange; its only Exchange voided; still in play.
  await seedBout(sp, 801, standard, {});
  await seedBout(sp, 802, standard, { exchanges: [{ voided: true }] });
  await seedBout(sp, 803, standard, { status: 'running', exchanges: [{ at: LAST_WEEK }] });
  await seedAi(sp);
  await sp`INSERT INTO global_persons (id, slug, display_name, given_name, family_name, is_fighter) VALUES
    (${PERSON.fighter}, 'activity-fighter', 'Probe Fighter', 'Probe', 'Fighter', true),
    (${PERSON.other}, 'activity-other', 'Probe Other', 'Probe', 'Other', false)`;
}

/** The last two weeks of a series, and the oldest: the only ones this check fills. */
const weeksOf = (oldest, before, last) => [oldest, ...Array(9).fill(0), before, last];
const EXPECTED = {
  since: '2019-05-01T10:00:00.000Z',
  weeks: {
    // Two Events' own, then the edges: now, 7 days less 1 ms | exactly 7 days | 84 days less 1 ms.
    registrations: weeksOf(1, 1, 4),
    accounts: weeksOf(1, 1, 1),
    organizations: weeksOf(0, 1, 0),
    events: weeksOf(0, 0, 2),
    tournaments: weeksOf(0, 1, 2),
    matches: weeksOf(0, 0, 2),
    exchanges: weeksOf(0, 1, 2),
  },
  activePeople: 2,
  announcements: { recipients: 6, undelivered: 4 },
  ai: {
    platform: { costEur: 1.75, calls: 1, failedCalls: 1 },
    others: { costEur: 0.5, calls: 2, failedCalls: 0 },
  },
  totals: { organizations: 1, events: 2, tournaments: 3, accounts: 3, fighters: 1 },
};

function countFailures(before, after) {
  const got = {
    ...after,
    since: after.since && new Date(after.since).toISOString(),
    totals: Object.fromEntries(
      Object.entries(after.totals).map(([key, n]) => [key, n - before.totals[key]]),
    ),
  };
  const failures = [];
  for (const [key, expected] of Object.entries(EXPECTED)) {
    const parts = key === 'weeks' || key === 'totals' ? Object.keys(expected) : [null];
    for (const part of parts) {
      const [have, want] = part ? [got[key]?.[part], expected[part]] : [got[key], expected];
      if (stable(have) !== stable(want))
        failures.push(
          `check 28: platform_activity counts ${part ? `${key}.${part}` : key} as ${stable(have)}, not ${stable(want)}`,
        );
    }
  }
  const unknown = Object.keys(got).filter((key) => !(key in EXPECTED));
  if (unknown.length > 0) failures.push(`check 28: platform_activity also answers ${unknown}`);
  return failures;
}

/** JSON with its keys sorted: jsonb keeps an order of its own. */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${key}:${stable(value[key])}`)
    .join(',')}}`;
}

/** What is wrong, as sentences; none when all is right. Run it after the seed, in its transaction. */
export async function platformActivityFailures(tx) {
  const failures = [];
  for (const role of ['anon', 'authenticated']) {
    const { failure } = await attempt(tx, async (sp) => {
      await sp`SET LOCAL ROLE ${sp(role)}`;
      return call(sp);
    });
    if (failure?.code !== '42501' || !failure.message.startsWith('permission denied for function'))
      failures.push(
        `check 28: platform_activity did not refuse ${role} on privilege: ${failure?.message ?? 'it answered'}`,
      );
  }
  const counted = await attempt(tx, async (sp) => {
    const before = await call(sp);
    await seed(sp);
    await sp`SET LOCAL ROLE service_role`;
    return countFailures(before, await call(sp));
  });
  if (counted.failure)
    failures.push(`check 28: platform_activity cannot be read: ${counted.failure.message}`);
  return [...failures, ...(counted.value ?? [])];
}
