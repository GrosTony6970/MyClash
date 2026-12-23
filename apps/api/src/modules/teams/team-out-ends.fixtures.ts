import { singleElimBracket } from '@myclash/rules/scheduling';
import type { SupabaseRow } from '../../common/testing/supabase-chain';
import { lyonsForfeited, lyonsRecordOn, teamRow, type LiveWorld } from './live-team-door.fixtures';
import type { PressEnds } from './team-out-ends';
import { bout, LYON, LYON_SINCE, METZ, NICE, NOW, PARIS, T } from './team-status.fixtures';

/**
 * The Tournaments in which Lyon is taken out, or brought back, and what its last forfeit then ends
 * (`team-out-ends.parity.test.ts`). Imported by that test and nothing else.
 */

const FORMAT = {
  ...{ start: 'pools', poolRounds: 1, cuts: [], ranking: 'last-round', ending: 'single_elim' },
};
const POOLS_ONLY = { ...FORMAT, ending: 'none' };
const CUT = { goOn: 2, by: 'overall', tiers: null };
const TWO = { ...FORMAT, poolRounds: 2, cuts: [CUT] };
const TWO_ONLY = { ...TWO, ending: 'none' };
const levels = (back: object) => ({
  ...TWO,
  cuts: [{ ...CUT, tiers: { lower: null, back } }],
});
/** Round 2 has Upper and Lower Pools, and the bracket takes the Upper places alone. */
const UPPER_ALONE = levels({ way: 'places' });

const R1 = { id: 'r1', type: 'pool', round: 1, drawn_at: null };
/** Round 2, prepared: its Matches have nobody in them; and drawn. */
const PREPARED = { id: 'r2', type: 'pool', round: 2, drawn_at: null };
const DRAWN = { ...PREPARED, drawn_at: NOW };
const BRACKET = { id: 'p-bracket', type: 'single_elim', round: null, config_json: {} };
/** What the bracket page stores of a fill by Pool place. */
const BY_PLACE = { populateSeedingMode: 'by-pool-place' };

const pool = (id: string, phase: string, tier: string | null = null): SupabaseRow => ({
  ...{ id, name: id, phase_id: phase, sort_order: 0, tier },
  pool_members: [LYON, PARIS, NICE, METZ].map((team) => ({
    registration_id: null,
    team_id: team,
    registrations: null,
    teams: { id: team, name: team, color: null, logo_url: null, out_status: null },
  })),
});
const fight = (id: string, inPool: string, over: SupabaseRow = {}) =>
  bout(id, LYON, PARIS, { phase_id: 'r1', pool_id: inPool, ...over });
const WON = { status: 'completed', blue_score: 5, winner_team_id: PARIS };
/** A Match with no Lyon in it. */
const other = (id: string, inPool: string, over: SupabaseRow = {}) =>
  fight(id, inPool, { red_team_id: NICE, blue_team_id: PARIS, ...over });
const IN_2 = { phase_id: 'r2' };

const SLOTS = singleElimBracket(4).slots.map((slot) => ({
  id: `R${slot.round}P${slot.position}`,
  phase_id: 'p-bracket',
  'phases.tournament_id': T,
  round: slot.round,
  position: slot.position,
  source_a_type: slot.sourceAType,
  source_a_ref: slot.homeSource,
  source_b_type: slot.sourceBType,
  source_b_ref: slot.awaySource,
  ...{ registration_a_id: null, registration_b_id: null, team_a_id: null, team_b_id: null },
}));
/** The Matches of the bracket: nobody in them, not started, but what `over` says of a slot. */
const bracketBouts = (over: Record<string, SupabaseRow> = {}) =>
  SLOTS.map((slot) => ({
    ...bout(`b-${slot.id}`, '', '', { phase_id: 'p-bracket', bracket_slot_id: slot.id }),
    ...{ red_team_id: null, blue_team_id: null, started_at: null },
    ...over[slot.id],
  }));
const PLAYED = { status: 'completed', red_team_id: NICE, blue_team_id: METZ, winner_team_id: NICE };
const ALL_PLAYED = Object.fromEntries(SLOTS.map(({ id }) => [id, PLAYED]));

export interface Story {
  format?: object;
  phases: SupabaseRow[];
  pools: SupabaseRow[];
  bouts: SupabaseRow[];
  status?: string;
  /** Who holds a side of a slot of the bracket already, by the slot's id. */
  seated?: Record<string, SupabaseRow>;
  /** Lyon is out: it comes back; `niceOut`: another team is out too. */
  back?: { niceOut: boolean };
}

export function worldOf({ format, phases, pools, bouts, status, back, seated }: Story): LiveWorld {
  const tournament = { ...{ event_id: 'e-1', entrant_kind: 'team' }, format_json: format ?? null };
  const embed = { ...tournament, events: { organization_id: 'org-1' } };
  const rows: SupabaseRow[] = phases.map((phase) => ({
    ...{ config_json: null, created_at: NOW, ...phase },
    ...{ tournament_id: T, tournaments: embed },
  }));
  const out = (id: string, is: boolean) =>
    is ? teamRow(id, 'withdrawn', LYON_SINCE) : teamRow(id);
  return {
    teams: [
      out(LYON, back !== undefined),
      out(PARIS, back !== undefined),
      out(NICE, back?.niceOut ?? false),
      out(METZ, false),
    ],
    phases: rows,
    pools,
    bouts: bouts.map((one) => ({
      phases: rows.find(({ id }) => id === one['phase_id']),
      ...one,
    })),
    forfeits: back ? [lyonsRecordOn('m-paris', PARIS), lyonsRecordOn('m-nice', NICE)] : [],
    ...(format && { format }),
    slots: phases.some(({ id }) => id === BRACKET.id)
      ? SLOTS.map((slot) => ({ ...slot, ...seated?.[slot.id] }))
      : [],
    tournament: {
      ...{ entrant_kind: 'team', status: status ?? 'running', scoring_config_json: null },
      ...{ ruleset_code: 'TF_v1', ruleset_version: '1.0.0', ruleset_config: {} },
    },
    more: {
      exchanges: { rows: [] },
      pool_members: {
        rows: pools.flatMap(({ id, tier, phase_id }) => ({
          ...{ id: `pm-${String(id)}`, registration_id: null, team_id: LYON },
          ...{ pools: { tier, phase_id }, 'pools.tier': tier, 'pools.phase_id': phase_id },
        })),
      },
    },
  };
}

const ONE_POOL = [pool('a', 'r1')];
const LAST = fight('m-last', 'a');
const TWO_ROUNDS = [pool('a', 'r1'), pool('b', 'r2')];
const FOUGHT_1 = other('m-1', 'a', WON);
/** A Match of round 2 with nobody in it. */
const EMPTY = other('m-2', 'b', { ...IN_2, red_team_id: null, blue_team_id: null });
const LEVELS = [pool('a', 'r1'), pool('u', 'r2', 'upper'), pool('l', 'r2', 'lower')];
const upper = (over: SupabaseRow = {}) => fight('m-u', 'u', { ...IN_2, ...over });
const lower = (over: SupabaseRow = {}) => fight('m-l', 'l', { ...IN_2, ...over });
const NO_LYON = { red_team_id: NICE };

/**
 * Zoé brings Lyon back. Paris and Nice are out too, so its two Matches are forfeited again at once, which ends
 * the Pools; Metz has the only seat taken of a bracket where nothing started.
 */
export const LYON_BACK_TO_A_SEAT: Story = {
  back: { niceOut: true },
  phases: [R1, BRACKET],
  pools: ONE_POOL,
  seated: { R1P1: { team_a_id: METZ } },
  bouts: [
    lyonsForfeited('m-paris', PARIS, { phase_id: 'r1', pool_id: 'a' }),
    lyonsForfeited('m-nice', NICE, { phase_id: 'r1', pool_id: 'a' }),
    ...bracketBouts(),
  ],
};

/** Each story, and what the last forfeit ends in it. */
export const CASES: [string, PressEnds, Story][] = [
  // One round.
  ['1 round, no bracket made yet', 'pools', { phases: [R1], pools: ONE_POOL, bouts: [LAST] }],
  [
    '1 round that is all of it',
    'tournament',
    { format: POOLS_ONLY, phases: [R1], pools: ONE_POOL, bouts: [LAST] },
  ],
  [
    '1 round that is all of it, in a draft Tournament',
    'pools',
    { format: POOLS_ONLY, status: 'draft', phases: [R1], pools: ONE_POOL, bouts: [LAST] },
  ],
  [
    '1 round, a bracket that waits',
    'bracket',
    { phases: [R1, BRACKET], pools: ONE_POOL, bouts: [LAST, ...bracketBouts()] },
  ],
  [
    '1 round, a Match left',
    null,
    {
      phases: [R1, BRACKET],
      pools: ONE_POOL,
      bouts: [LAST, other('m-1', 'a'), ...bracketBouts()],
    },
  ],
  [
    '1 round, a paused Match left',
    null,
    {
      phases: [R1, BRACKET],
      pools: ONE_POOL,
      bouts: [LAST, other('m-1', 'a', { status: 'paused' }), ...bracketBouts()],
    },
  ],
  [
    '1 round that is all of it, a paused Match left',
    null,
    {
      format: POOLS_ONLY,
      phases: [R1],
      pools: ONE_POOL,
      bouts: [LAST, other('m-1', 'a', { status: 'paused' })],
    },
  ],
  [
    '1 round, a voided Match: its Pool never reads as over, so the bracket waits',
    'pools',
    {
      phases: [R1, BRACKET],
      pools: ONE_POOL,
      bouts: [LAST, other('m-1', 'a', { status: 'voided' }), ...bracketBouts()],
    },
  ],
  [
    '1 round, a Pool with no Match: the bracket waits',
    'pools',
    {
      phases: [R1, BRACKET],
      pools: [...ONE_POOL, pool('empty', 'r1')],
      bouts: [LAST, ...bracketBouts()],
    },
  ],
  [
    '1 round, round 1 of the bracket started',
    'pools',
    {
      phases: [R1, BRACKET],
      pools: ONE_POOL,
      bouts: [LAST, ...bracketBouts({ R1P2: { status: 'running' } })],
    },
  ],
  [
    '1 round, a voided Match in round 1 of the bracket: no start',
    'bracket',
    {
      phases: [R1, BRACKET],
      pools: ONE_POOL,
      bouts: [LAST, ...bracketBouts({ R1P2: { status: 'voided' } })],
    },
  ],
  [
    '1 round, a Match of round 2 of the bracket over: the gate reads round 1 alone',
    'bracket',
    {
      phases: [R1, BRACKET],
      pools: ONE_POOL,
      bouts: [LAST, ...bracketBouts({ R2P1: PLAYED })],
    },
  ],
  [
    'a format that cannot be read',
    null,
    { format: { poolRounds: 7 }, phases: [R1], pools: ONE_POOL, bouts: [LAST] },
  ],
  [
    'no Match to forfeit',
    null,
    { phases: [R1, BRACKET], pools: ONE_POOL, bouts: [FOUGHT_1, ...bracketBouts()] },
  ],
  [
    'no Match to forfeit, 1 round that is all of it',
    null,
    { format: POOLS_ONLY, phases: [R1], pools: ONE_POOL, bouts: [FOUGHT_1] },
  ],
  [
    'a Match of round 1, round 2 of 2 over already: only a Match of the last round fills the bracket',
    'round',
    {
      format: TWO,
      phases: [R1, DRAWN, BRACKET],
      pools: TWO_ROUNDS,
      bouts: [LAST, other('m-2', 'b', { ...IN_2, ...WON }), ...bracketBouts()],
    },
  ],
  // Two rounds, and the forfeit ends round 1.
  ...(
    [
      ['no bracket in the format', TWO_ONLY, []],
      ['a bracket that waits', TWO, [BRACKET]],
    ] as const
  ).flatMap(([after, format, bracket]): [string, PressEnds, Story][] => {
    const more = bracket.length > 0 ? bracketBouts() : [];
    const about = { format, pools: TWO_ROUNDS };
    return [
      [
        `end of round 1 of 2, round 2 not prepared, ${after}`,
        'round',
        { ...about, phases: [R1, ...bracket], pools: ONE_POOL, bouts: [LAST, ...more] },
      ],
      [
        `end of round 1 of 2, round 2 prepared with no Match, ${after}`,
        'round',
        { ...about, phases: [R1, PREPARED, ...bracket], bouts: [LAST, ...more] },
      ],
      [
        `end of round 1 of 2, round 2 prepared, ${after}`,
        'round',
        { ...about, phases: [R1, PREPARED, ...bracket], bouts: [LAST, EMPTY, ...more] },
      ],
      [
        `end of round 2 of 2, ${after}`,
        bracket.length > 0 ? 'bracket' : 'tournament',
        {
          ...about,
          phases: [R1, DRAWN, ...bracket],
          bouts: [FOUGHT_1, fight('m-2', 'b', IN_2), ...more],
        },
      ],
    ];
  }),
  // Round 2 with levels.
  [
    'the last Upper Match, a Lower one left',
    'bracket',
    {
      format: UPPER_ALONE,
      phases: [R1, DRAWN, BRACKET],
      pools: LEVELS,
      bouts: [FOUGHT_1, upper(), lower(NO_LYON), ...bracketBouts()],
    },
  ],
  [
    'the last Lower Match, an Upper one left',
    null,
    {
      format: UPPER_ALONE,
      phases: [R1, DRAWN, BRACKET],
      pools: LEVELS,
      bouts: [FOUGHT_1, upper(NO_LYON), lower(), ...bracketBouts()],
    },
  ],
  [
    'a Lower Match, the Upper Pools over and the bracket not started: it is filled again',
    'bracket',
    {
      format: UPPER_ALONE,
      phases: [R1, DRAWN, BRACKET],
      pools: LEVELS,
      bouts: [FOUGHT_1, upper({ ...NO_LYON, ...WON }), lower(), ...bracketBouts()],
    },
  ],
  [
    'the last Lower Match, after the champion of a bracket of the Upper Pools alone',
    'tournament',
    {
      format: UPPER_ALONE,
      phases: [R1, DRAWN, BRACKET],
      pools: LEVELS,
      bouts: [FOUGHT_1, upper({ ...NO_LYON, ...WON }), lower(), ...bracketBouts(ALL_PLAYED)],
    },
  ],
  // The Lower Pools have bracket seats: only a bracket seeded from the Pools is refused for them.
  ...(
    [
      ['seeded as by default', 4, 'round', {}],
      ['at random', 4, 'bracket', { seedingStrategy: 'random' }],
      ['by rating', 4, 'bracket', { seedingStrategy: 'by-rating' }],
      ['at random, filled by place', 1, 'bracket', { seedingStrategy: 'random', ...BY_PLACE }],
      ['by rank, filled by place', 1, 'round', { seedingStrategy: 'by-pool-rank', ...BY_PLACE }],
    ] as const
  ).map(([what, seats, ends, config_json]): [string, PressEnds, Story] => [
    `the last Match, ${seats} of 4 seats for the Lower Pools, a bracket ${what}`,
    ends,
    {
      format: levels({ way: 'seats', seats }),
      phases: [R1, DRAWN, { ...BRACKET, config_json }],
      pools: LEVELS,
      bouts: [FOUGHT_1, upper({ ...NO_LYON, ...WON }), lower(), ...bracketBouts()],
    },
  ]),
  // Brought back: Paris is out too, so Lyon's Match against it is forfeited again.
  ...([true, false] as const).flatMap((niceOut): [string, PressEnds, Story][] => {
    const bouts = [
      lyonsForfeited('m-paris', PARIS, { phase_id: 'r1', pool_id: 'a' }),
      lyonsForfeited('m-nice', NICE, { phase_id: 'r1', pool_id: 'a' }),
    ];
    const what = niceOut ? 'every Match forfeited again' : 'a Match to fight again';
    const back = { niceOut };
    return [
      [
        `back, ${what}, a bracket that waits`,
        niceOut ? 'bracket' : null,
        {
          back,
          phases: [R1, BRACKET],
          pools: ONE_POOL,
          bouts: [...bouts, ...bracketBouts()],
        },
      ],
      [
        `back, ${what}, 1 round that is all of it`,
        niceOut ? 'tournament' : null,
        { back, format: POOLS_ONLY, phases: [R1], pools: ONE_POOL, bouts },
      ],
    ];
  }),
];
