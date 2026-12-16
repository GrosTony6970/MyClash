/**
 * A Tournament's format and a Pool phase's round (migration 0313). Run by the cascade probe
 * (`db-cascade-probe.mjs`) on its disposable replay.
 *
 * The story: Marie's Tournament has two pool rounds. Each case makes its own Tournament under the
 * seed's Event, as the service role (the API's client), and is rolled back:
 *   - a second Pool phase for round 1 is refused by the unique index (23505);
 *   - a Pool phase of round 2 on a Tournament with no format is refused (`pool_round_above_format`);
 *     with two rounds it is taken;
 *   - the format put back to one round while round 2 exists is refused (`format_below_rounds`);
 *   - a Swiss phase beside two rounds is refused, and two rounds beside a Swiss phase
 *     (`swiss_with_pool_rounds`), by the phase trigger and by the format trigger;
 *   - a Swiss phase of round 2 is refused by `phases_round_known` (its Tournament's format has
 *     Swiss, so 0322's phase trigger lets it through to the CHECK);
 *   - a team Tournament of two rounds is refused (`tournaments_team_format`, 0322); an individual
 *     one of two rounds switched to team with its format cleared is taken, kept is refused.
 * Then two connections, on committed rows: a phase of round 2 written and not committed, the format
 * lowered by another, which waits and is refused; and the reverse. The race Tournaments go with the
 * seed's Event, by the probe's club delete.
 */
import postgres from 'postgres';

import { rolledBack } from './lineup-write-kit.mjs';
import { race } from './team-kind-race.mjs';

const TWO = { poolRounds: 2, cuts: [{ goOn: 8, by: 'overall' }], ranking: 'stage-first' };
/** Swiss, then single elimination (0322: a Swiss phase must be in its format). */
const SWISS = {
  start: 'swiss',
  poolRounds: 1,
  cuts: [],
  ranking: 'last-round',
  ending: 'single_elim',
};

/** A new Tournament of `event` of `kind` and `format` (null: none), with no entrant; its id. */
async function tournament(q, event, slug, format = null, kind = 'individual') {
  const [{ id }] =
    await q`INSERT INTO tournaments (event_id, slug, name, status, entrant_kind, format_json)
                           VALUES (${event}, ${slug}, ${slug}, 'draft', ${kind}, ${format}::jsonb)
                           RETURNING id`;
  return id;
}

const phase = (q, id, type, round = 1) =>
  q`INSERT INTO phases (tournament_id, type, round) VALUES (${id}, ${type}, ${round})`;

const setFormat = (q, id, format) =>
  q`UPDATE tournaments SET format_json = ${format}::jsonb WHERE id = ${id}`;

/** The case's error: the constraint it was refused by, or its SQLSTATE; null when it was taken. */
const refusalOf = ({ error }) => (error ? (error.constraint_name ?? error.code) : null);

const CASES = [
  {
    what: 'a second Pool phase for round 1',
    refusedBy: 'phases_one_pool_phase_per_round',
    write: async (q, event) => {
      const id = await tournament(q, event, 'rounds-twice');
      await phase(q, id, 'pool');
      await phase(q, id, 'pool');
    },
  },
  {
    what: 'a Pool phase of round 2 on a Tournament with no format',
    refusedBy: 'pool_round_above_format',
    write: async (q, event) => phase(q, await tournament(q, event, 'rounds-none'), 'pool', 2),
  },
  {
    what: 'a Pool phase of round 2 on a Tournament of two rounds',
    refusedBy: null,
    write: async (q, event) => {
      const id = await tournament(q, event, 'rounds-two', TWO);
      await phase(q, id, 'pool');
      await phase(q, id, 'pool', 2);
    },
  },
  {
    what: 'the format put back to one round while round 2 exists',
    refusedBy: 'format_below_rounds',
    write: async (q, event) => {
      const id = await tournament(q, event, 'rounds-lowered', TWO);
      await phase(q, id, 'pool', 2);
      await setFormat(q, id, null);
    },
  },
  {
    what: 'a Swiss phase beside two rounds',
    refusedBy: 'swiss_with_pool_rounds',
    write: async (q, event) => phase(q, await tournament(q, event, 'rounds-swiss', TWO), 'swiss'),
  },
  {
    what: 'two rounds beside a Swiss phase',
    refusedBy: 'swiss_with_pool_rounds',
    write: async (q, event) => {
      const id = await tournament(q, event, 'swiss-rounds', SWISS);
      await phase(q, id, 'swiss');
      await setFormat(q, id, TWO);
    },
  },
  {
    what: 'a Swiss phase of round 2',
    refusedBy: 'phases_round_known',
    write: async (q, event) => phase(q, await tournament(q, event, 'swiss-two', SWISS), 'swiss', 2),
  },
  {
    what: 'a team Tournament of two rounds',
    refusedBy: 'tournaments_team_format',
    write: (q, event) => tournament(q, event, 'team-two', TWO, 'team'),
  },
  {
    what: 'a Tournament of two rounds switched to team, its format cleared',
    refusedBy: null,
    write: async (q, event) => {
      const id = await tournament(q, event, 'two-to-team', TWO);
      await q`UPDATE tournaments SET entrant_kind = 'team', format_json = NULL WHERE id = ${id}`;
    },
  },
  {
    what: 'a Tournament of two rounds switched to team, its format kept',
    refusedBy: 'tournaments_team_format',
    write: async (q, event) => {
      const id = await tournament(q, event, 'two-to-team-kept', TWO);
      await q`UPDATE tournaments SET entrant_kind = 'team' WHERE id = ${id}`;
    },
  },
];

async function rolledBackCases({ watch, check, event }) {
  for (const { what, refusedBy, write } of CASES) {
    const result = await rolledBack(watch, (tx) => write(tx, event));
    const refused = refusalOf(result);
    check(
      refusedBy ? `${what} is refused by ${refusedBy}` : `${what} is taken`,
      refused === refusedBy,
      result.error?.message ?? 'taken',
    );
  }
}

/** Refused as the API reads it: SQLSTATE 23514 and the message starting with the name. */
const refusedWith = (outcome, name) =>
  outcome?.code === '23514' && outcome.refused?.startsWith(`${name}:`) === true;

const RACES = [
  {
    what: 'the format lowered while a phase of round 2 is written',
    slug: 'rounds-race-phase-first',
    first: (tx, id) => phase(tx, id, 'pool', 2),
    second: (sp, id) => setFormat(sp, id, null),
    refusedWith: 'format_below_rounds',
  },
  {
    what: 'a phase of round 2 while the format is lowered',
    slug: 'rounds-race-format-first',
    first: (tx, id) => setFormat(tx, id, null),
    second: (sp, id) => phase(sp, id, 'pool', 2),
    refusedWith: 'pool_round_above_format',
  },
];

/** Committed: each race on a new Tournament of two rounds. Two checks each. */
async function races({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    for (const spec of RACES) {
      const id = await tournament(watch, event, spec.slug, TWO);
      const { b, waited } = await race(
        conns,
        (tx) => spec.first(tx, id),
        (sp) => spec.second(sp, id),
      );
      check(`${spec.what}: the second waits on the first`, waited, 'not blocked');
      check(
        `${spec.what}: the second is refused 23514 with ${spec.refusedWith}`,
        refusedWith(b, spec.refusedWith),
        JSON.stringify(b),
      );
    }
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}

export async function poolRoundsCases(conns) {
  await rolledBackCases(conns);
  await races(conns);
}
