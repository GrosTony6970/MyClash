/**
 * Several teams saved in one call (migration 0346, `save_teams`): all or none. Run by the cascade probe
 * (`db-cascade-probe.mjs`) on its disposable replay. Every call as the service role (the API's client);
 * each case rolled back, but the races (`save-teams-race.mjs`).
 *
 * The rows, committed under the seed's Event (the club delete takes them): a team Tournament with Lyon,
 * Paris and Nice, teams of 3. Lyon: Anna on Slot 1, Captain, Ben on Slot 2, Cleo in reserve. Paris: Dan on
 * Slot 1, Captain, Eve on Slot 2. Nice: Fay on Slot 1, Gus on Slot 2. Hal is on no team. A second team
 * Tournament holds Oslo.
 *
 * What it checks:
 *   - two people who change teams, and a chain of three; the ids answered, in the order of the list;
 *   - two teams that swap their names, a chain of names, a new team that takes a name just left;
 *   - a team made smaller, whose displaced member goes to another team of the list;
 *   - a refusal at the last team of the list: the first is untouched, its name too;
 *   - the cap: a new team over it is refused, a rename and a swap over it pass, an out team is not counted;
 *   - the presence of a key decides: null clears a colour and a seed, no key leaves them;
 *   - `accepts` alone writes its rows and no Slot; ratings and acceptances go with a roster;
 *   - a roster that is not the one read, on one team of three, or none sent: `team_changed`, 23514;
 *   - a team of another Tournament, an individual Tournament: refused by name;
 *   - the function is closed to the web roles.
 */
import { asService, attempt, isRefusal, rolledBackCase } from './armoury-calls-kit.mjs';
import { rosterOf, seat } from './team-roster-race.mjs';
import {
  ANNA,
  BEN,
  CLEO,
  DAN,
  EVE,
  FAY,
  GUS,
  HAL,
  INDIVIDUAL,
  LYON,
  NICE,
  OSLO,
  PARIS,
  READ,
  TOURNAMENT,
  asRows,
  reserve,
  saveTeams,
  seedSaveTeams,
} from './save-teams-kit.mjs';
import { saveTeamsRaces } from './save-teams-race.mjs';

/** A team of the list whose roster becomes `members`, from the roster read. */
const roster = (id, members, over = {}) => ({ id, size: 3, members, expected: READ[id], ...over });

/** Saves as the service role; what it raised, the ids, and the three rosters and names after. */
async function saved(tx, teams, tournament = TOURNAMENT) {
  await asService(tx);
  const { rows, ...refused } = await attempt(tx, (sp) => saveTeams(sp, teams, tournament));
  const names = await tx`SELECT id, name FROM teams WHERE tournament_id = ${TOURNAMENT}`;
  return {
    refused: rows ? null : refused,
    ids: rows?.map((row) => row.id),
    rosters: await Promise.all([LYON, PARIS, NICE].map((team) => rosterOf(tx, team))),
    names: Object.fromEntries(names.map((row) => [row.id, row.name])),
  };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const UNTOUCHED = [LYON, PARIS, NICE].map((team) => asRows(READ[team].members));
const NAMES = { [LYON]: 'Lyon', [PARIS]: 'Paris', [NICE]: 'Nice' };

/** Lists that are taken: `holds` reads what `saved` answers. */
const TAKEN = [
  {
    what: 'Ben and Eve change teams: both rosters are written, the ids in the order of the list',
    teams: [
      roster(PARIS, [seat(DAN, 1, true), seat(BEN, 2)]),
      roster(LYON, [seat(ANNA, 1, true), seat(EVE, 2), reserve(CLEO)]),
    ],
    holds: ({ ids, rosters }) =>
      same(ids, [PARIS, LYON]) &&
      same(rosters[0], asRows([seat(ANNA, 1, true), seat(EVE, 2), reserve(CLEO)])) &&
      same(rosters[1], asRows([seat(DAN, 1, true), seat(BEN, 2)])),
  },
  {
    what: 'a chain of three: Ben to Paris, Eve to Nice, Gus to Lyon',
    teams: [
      roster(LYON, [seat(ANNA, 1, true), seat(GUS, 2), reserve(CLEO)]),
      roster(PARIS, [seat(DAN, 1, true), seat(BEN, 2)]),
      roster(NICE, [seat(FAY, 1), seat(EVE, 2)]),
    ],
    holds: ({ rosters }) =>
      same(
        rosters.map((r) => r[1][1]),
        [GUS, BEN, EVE],
      ),
  },
  {
    what: 'two teams swap their names',
    teams: [
      { id: LYON, name: 'Paris' },
      { id: PARIS, name: 'Lyon' },
    ],
    holds: ({ names, rosters }) =>
      same([names[LYON], names[PARIS]], ['Paris', 'Lyon']) && same(rosters, UNTOUCHED),
  },
  {
    what: 'a new team takes the name Lyon leaves, and Paris takes the one of Nice',
    teams: [
      { name: 'Lyon', slug: 'lyon-new', size: 3 },
      { id: LYON, name: 'Lyon Lions' },
      { id: PARIS, name: 'nice' },
      { id: NICE, name: 'Nice Two' },
    ],
    holds: ({ ids, names }) =>
      names[ids[0]] === 'Lyon' &&
      same([names[LYON], names[PARIS], names[NICE]], ['Lyon Lions', 'nice', 'Nice Two']),
  },
  {
    what: 'Lyon becomes a team of 1, and Ben, displaced, goes to a new team with Hal',
    teams: [
      { name: 'Tours', slug: 'tours', size: 2, members: [seat(BEN, 1, true), seat(HAL, 2)] },
      roster(LYON, [seat(ANNA, 1, true), reserve(CLEO)], { size: 1 }),
    ],
    after: (tx, { ids }) => rosterOf(tx, ids[0]),
    holds: ({ rosters, more }) =>
      same(rosters[0], asRows([seat(ANNA, 1, true), reserve(CLEO)])) &&
      same(more, asRows([seat(BEN, 1, true), seat(HAL, 2)])),
  },
  {
    what: 'Lyon becomes a team of 4 with Anna on Slot 4, and Ben leaves',
    teams: [roster(LYON, [seat(ANNA, 4, true), reserve(CLEO)], { size: 4 })],
    holds: ({ rosters }) => same(rosters[0], asRows([seat(ANNA, 4, true), reserve(CLEO)])),
  },
  {
    what: 'over the cap, a rename and a swap still pass',
    before: (tx) => tx`UPDATE tournaments SET max_participants = 2 WHERE id = ${TOURNAMENT}`,
    teams: [
      { id: NICE, name: 'Nice Two' },
      roster(PARIS, [seat(DAN, 1, true), seat(BEN, 2)]),
      roster(LYON, [seat(ANNA, 1, true), seat(EVE, 2), reserve(CLEO)]),
    ],
    holds: ({ names, rosters }) => names[NICE] === 'Nice Two' && rosters[0][1][1] === EVE,
  },
  {
    what: 'a new team fits a cap of 3 when one team is out',
    before: async (tx) => {
      await tx`UPDATE tournaments SET max_participants = 3 WHERE id = ${TOURNAMENT}`;
      await tx`UPDATE teams SET out_status = 'withdrawn', out_since = now() WHERE id = ${NICE}`;
    },
    teams: [{ name: 'Tours', slug: 'tours', size: 3 }],
    holds: ({ ids, names }) => ids.length === 1 && names[ids[0]] === 'Tours',
  },
  {
    what: 'null clears a colour and a seed, and a key not sent leaves them',
    before: (tx) =>
      tx`UPDATE teams SET color = 'red', seed = 4 WHERE tournament_id = ${TOURNAMENT}`,
    teams: [
      { id: LYON, color: null, seed: null },
      { id: PARIS, seed: 7 },
      { id: NICE, color: 'green' },
      { name: 'Tours', slug: 'tours', size: 3, color: 'blue', seed: 9 },
    ],
    after: (tx) => tx`SELECT name, color, seed, slug FROM teams
                       WHERE tournament_id = ${TOURNAMENT} ORDER BY name`,
    holds: ({ more }) =>
      same(
        more.map((r) => [r.name, r.color, r.seed, r.slug]),
        [
          ['Lyon', null, null, 'save-lyon'],
          ['Nice', 'green', 4, 'save-nice'],
          ['Paris', 'red', 7, 'save-paris'],
          ['Tours', 'blue', 9, 'tours'],
        ],
      ),
  },
];

const USER = '11111111-1111-4111-8111-111111111111';
const accept = (rosterKey) => ({
  kind: 'size',
  status: 'breaks',
  roster_key: rosterKey,
  rule_key: 'rule',
  accepted_by_user_id: USER,
});
const acceptedAndRated = async (tx) => ({
  accepts: await tx`SELECT team_id, roster_key FROM team_rule_exceptions
                     WHERE team_id IN (${LYON}, ${PARIS}) ORDER BY roster_key`,
  ratings: await tx`SELECT person_id, rating::int AS rating FROM team_member_ratings
                     WHERE team_id IN (${LYON}, ${PARIS})`,
  slots: await tx`SELECT id FROM team_slots WHERE team_id = ${LYON} ORDER BY id`,
});

/** `accepts` alone, twice (the second replaces the first), beside a roster with both. */
async function acceptances(watch, check) {
  await rolledBackCase(
    watch,
    check,
    '`accepts` alone writes its row and no Slot; with a roster, its ratings and acceptances go too',
    async (tx) => {
      const before = await acceptedAndRated(tx);
      const lyon = (key) => ({ id: LYON, expected: READ[LYON], accepts: [accept(key)] });
      await saved(tx, [lyon('old')]);
      const { refused, rosters } = await saved(tx, [
        lyon('lyon'),
        roster(PARIS, [seat(DAN, 1, true), seat(HAL, 2)], {
          ratings: [{ person_id: HAL, weapon: 'Longsword', rating: 1500 }],
          accepts: [accept('paris')],
        }),
      ]);
      return { before, refused, rosters, now: await acceptedAndRated(tx) };
    },
    ({ before, refused, rosters, now }) =>
      refused === null &&
      same(rosters[0], UNTOUCHED[0]) &&
      same(before.slots, now.slots) &&
      same(
        now.accepts.map((r) => [r.team_id, r.roster_key]),
        [
          [LYON, 'lyon'],
          [PARIS, 'paris'],
        ],
      ) &&
      same(
        now.ratings.map((r) => [r.person_id, r.rating]),
        [[HAL, 1500]],
      ),
  );
}

const SWAP = [
  { id: NICE, name: 'Nice Two' },
  roster(LYON, [seat(ANNA, 1, true), seat(EVE, 2), reserve(CLEO)]),
  roster(PARIS, [seat(DAN, 1, true), seat(BEN, 2)]),
];
/** Lists that are refused: the reason, and nothing written. */
const REFUSED = [
  {
    what: 'the last team of the list holds a person of a team not in it',
    teams: [...SWAP, { name: 'Tours', slug: 'tours', size: 3, members: [seat(FAY, 1)] }],
    reason: 'team_member_elsewhere:',
  },
  {
    what: 'a roster changed since, on one team of three',
    before: (tx) => tx`UPDATE team_slots SET is_captain = false WHERE team_id = ${PARIS}`,
    teams: SWAP,
    reason: 'team_changed:',
    detail: { teamId: PARIS },
  },
  {
    what: 'the roster of a changed team already equal to the one sent: compared with the one read',
    before: (tx) => tx`DELETE FROM team_slots WHERE person_id = ${CLEO}`,
    teams: [roster(LYON, [seat(ANNA, 1, true), seat(BEN, 2)])],
    reason: 'team_changed:',
  },
  {
    what: 'members with no roster read',
    teams: [roster(NICE, [seat(FAY, 1)], { expected: undefined })],
    reason: 'team_changed:',
  },
  {
    what: '`accepts` alone with no roster read',
    teams: [{ id: LYON, accepts: [accept('lyon')] }],
    reason: 'team_changed:',
  },
  {
    what: 'a new name sent with a roster that is not the one read',
    teams: [{ id: LYON, name: 'Lyon Lions', expected: READ[PARIS] }],
    reason: 'team_changed:',
  },
  {
    what: '`accepts` alone for a roster that is not the one read',
    teams: [{ id: LYON, expected: READ[PARIS], accepts: [accept('lyon')] }],
    reason: 'team_changed:',
  },
  {
    what: 'a new team at the cap, beside a rename',
    before: (tx) => tx`UPDATE tournaments SET max_participants = 3 WHERE id = ${TOURNAMENT}`,
    teams: [
      { id: NICE, name: 'Nice Two' },
      { name: 'Tours', slug: 'tours', size: 3 },
    ],
    reason: 'teams_full:',
    detail: { cap: 3, new: 1, inCount: 3 },
  },
  {
    what: 'a team of another Tournament',
    teams: [
      { id: NICE, name: 'Nice Two' },
      { id: OSLO, name: 'Oslo Two' },
    ],
    reason: 'team_not_found:',
    detail: { teamId: OSLO },
  },
];

async function refusals(watch, check) {
  for (const { what, before, teams, reason, detail } of REFUSED)
    await rolledBackCase(
      watch,
      check,
      `${what}: refused ${reason} and nothing is written`,
      async (tx) => {
        await before?.(tx);
        const rosters = await Promise.all([LYON, PARIS, NICE].map((team) => rosterOf(tx, team)));
        const got = await saved(tx, teams);
        const [oslo] = await tx`SELECT name FROM teams WHERE id = ${OSLO}`;
        return { ...got, kept: same(got.rosters, rosters), oslo: oslo.name };
      },
      ({ refused, kept, names, oslo }) =>
        isRefusal(refused, '23514', reason) &&
        (!detail || same(JSON.parse(refused.detail), detail)) &&
        kept &&
        same(names, NAMES) &&
        oslo === 'Oslo',
    );
  await rolledBackCase(
    watch,
    check,
    'an individual Tournament takes no team: refused teams_not_team',
    (tx) => saved(tx, [{ name: 'Tours', slug: 'tours', size: 3 }], INDIVIDUAL),
    ({ refused }) => isRefusal(refused, '23514', 'teams_not_team:'),
  );
}

async function taken(watch, check) {
  for (const { what, before, teams, after, holds } of TAKEN)
    await rolledBackCase(
      watch,
      check,
      what,
      async (tx) => {
        await before?.(tx);
        const got = await saved(tx, teams);
        return { ...got, more: got.refused ? null : await after?.(tx, got) };
      },
      (got) => got.refused === null && holds(got),
    );
}

async function closed(watch, check) {
  const [row] = await watch`
    SELECT bool_or(has_function_privilege(r.role, p.oid, 'EXECUTE')) AS web,
           count(DISTINCT p.oid)::int AS functions
      FROM pg_proc p, (VALUES ('anon'), ('authenticated')) AS r(role)
     WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'save_teams'`;
  check(
    'no web role runs `save_teams`, of one signature',
    row.web === false && row.functions === 1,
    JSON.stringify(row),
  );
}

/** Every case; each check counted by the caller's `check(label, ok, detail)`. */
export async function saveTeamsCases({ databaseUrl, watch, check, event }) {
  await seedSaveTeams(watch, event);
  await taken(watch, check);
  await acceptances(watch, check);
  await refusals(watch, check);
  await closed(watch, check);
  await saveTeamsRaces({ databaseUrl, watch, check });
}
