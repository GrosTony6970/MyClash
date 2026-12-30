import { vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { builtInResolver } from '../matches/built-in-resolver.fixtures';
import { ScoringService } from '../matches/scoring.service';
import {
  ANNA,
  BEN,
  CHLOE,
  LINK_TABLES,
  LYON,
  PARIS,
  SLOTS,
  TEAMS,
  hit,
  onPiste,
  profileEmbed,
  teamBout,
  teamCard,
  tfRules,
} from '../matches/team-scorers.fixtures';
import { OrganizationsService } from '../organizations/organizations.service';
import { pseudonymFor, slugFor } from '../privacy/erasure-redaction';
import { PublicTeamsController } from './public-teams.controller';
import { PublicTeamsService } from './public-teams.service';

/**
 * The public teams of a Tournament and a team's page (slice 4 plan, A4): the Team Open of the
 * Paris Open, with Lyon and Paris (`team-scorers.fixtures.ts`). Lyon's bouts: A (red, one round),
 * B (blue, best of 3), C (a forfeit won on the lower score), D (a bracket bye, its other side not
 * known), G (not fought yet), E (voided). F, not fought yet, is Paris against Nice.
 */
export { ANNA, BEN, CHLOE, LYON, PARIS };
export const EVENT = 'paris-open';
export const TEST_EVENT = 'test-event';
export const TOURNAMENT = 'team-open';
export const SOLO = 'longsword';
const T = 'tournament-1';
export const MEMBER = 'a0000000-0000-4000-8000-000000000001';

export const req = (user?: string) =>
  ({
    headers: {},
    cookies: {},
    identity: user ? { kind: 'claimed', userId: user, email: null } : { kind: 'anonymous' },
    staffSession: null,
  }) as never;

const event = (id: string, slug: string, over: Record<string, unknown> = {}) => ({
  id,
  slug,
  status: 'published',
  organization_id: 'org-a',
  event_kind: null,
  ...over,
});

const tournament = (id: string, eventId: string, slug: string, over = {}) => ({
  id,
  event_id: eventId,
  slug,
  status: 'running',
  entrant_kind: 'team',
  ...over,
});

const embed = (id: string, name: string, color: string | null) => ({
  id,
  name,
  color,
  logo_url: null,
  size: 3,
});
const LYON_SIDE = embed(LYON, 'Lyon', 'red');
const PARIS_SIDE = embed(PARIS, 'Paris', 'blue');

/** A bout of the Team Open: the phase's Tournament, and the inputs of its code. */
export const bout = (id: string, at: string | null, over: Record<string, unknown> = {}) =>
  teamBout({
    id,
    'phases.tournament_id': T,
    phases: {
      type: 'pool',
      tournament_id: T,
      config_json: {},
      tournaments: { weapon: 'longsword' },
    },
    pools: { sort_order: 0 },
    bracket_slots: null,
    swiss_rounds: null,
    match_number_label: 'L1-P1-M01',
    scheduled_at: at,
    red_team: LYON_SIDE,
    blue_team: PARIS_SIDE,
    ...over,
  });

/** Paris red, Lyon blue. */
const lyonBlue = {
  red_team_id: PARIS,
  blue_team_id: LYON,
  red_team: PARIS_SIDE,
  blue_team: LYON_SIDE,
};

export const BOUTS = [
  bout('bout-a', '2026-12-05T09:00:00Z', { red_score: 5, blue_score: 1 }),
  bout('bout-b', '2026-12-05T10:00:00Z', {
    ...lyonBlue,
    match_number_label: 'L1-P1-M02',
    match_rules: tfRules(3),
    current_round: 3,
    rounds_json: [
      { round: 1, redScore: 0, blueScore: 2, winnerColor: 'blue', endReason: 'time_limit' },
      { round: 2, redScore: 2, blueScore: 2, winnerColor: 'red', endReason: 'time_limit' },
    ],
    // The last round's board: Paris led 3-1 when a black card gave the round, and the series,
    // to Lyon. Lyon won 2-1 on rounds.
    red_score: 3,
    blue_score: 1,
    red_round_wins: 1,
    blue_round_wins: 2,
  }),
  // A forfeit: Lyon wins on the lower score.
  bout('bout-c', '2026-12-05T11:00:00Z', { red_score: 0, blue_score: 3, end_reason: 'forfeit' }),
  // A bracket bye: completed, its other side never known. Never priced (it is not two teams).
  bout('bout-d', '2026-12-05T12:00:00Z', {
    blue_team_id: null,
    blue_team: null,
    red_score: 0,
    blue_score: 0,
  }),
  // Best of 3, not fought yet: no round won by either side.
  bout('bout-g', null, {
    status: 'scheduled',
    winner_team_id: null,
    red_score: 0,
    blue_score: 0,
    match_rules: tfRules(3),
  }),
  bout('bout-e', '2026-12-05T08:00:00Z', { status: 'voided' }),
  bout('bout-f', '2026-12-05T13:00:00Z', {
    status: 'scheduled',
    winner_team_id: null,
    red_team_id: PARIS,
    blue_team_id: 'team-nice',
    red_team: PARIS_SIDE,
    blue_team: embed('team-nice', 'Nice', null),
  }),
];

/** A hit of bout `id` with Lyon red (`onPiste`), its id unique over every bout. */
export const lyonRedHit = (id: string, ...args: Parameters<typeof onPiste>) => ({
  ...onPiste(...args),
  id: `${id}-e${args[0]}`,
  match_id: id,
});

/** A hit of bout `id` with Lyon blue: Lyon's member row and number in the blue columns. */
const lyonBlueHit = (
  id: string,
  seq: number,
  color: 'red' | 'blue',
  value: number,
  lyon: [string, number],
  round: number,
) => ({
  ...hit(seq, color, value),
  id: `${id}-e${seq}`,
  match_id: id,
  round_number: round,
  red_team_slot_id: null,
  red_position: 1,
  blue_team_slot_id: lyon[0],
  blue_position: lyon[1],
});

export const EXCHANGES = [
  lyonRedHit('bout-a', 1, 'red', 3, [ANNA, 1]),
  lyonRedHit('bout-a', 2, 'red', 2, [BEN, 2]),
  lyonRedHit('bout-a', 3, 'blue', 1, [ANNA, 1]),
  lyonBlueHit('bout-b', 1, 'blue', 2, [ANNA, 1], 1),
  // Chloé (a Reserve) on number 2: Ben held it in bout A.
  lyonBlueHit('bout-b', 2, 'blue', 1, [CHLOE, 2], 2),
  lyonBlueHit('bout-b', 3, 'red', 2, [CHLOE, 2], 2),
  lyonBlueHit('bout-b', 4, 'blue', 1, [ANNA, 1], 3),
  // A voided bout's hit: never counted.
  lyonRedHit('bout-e', 1, 'red', 9, [ANNA, 1]),
];

export const CARDS = [{ ...teamCard('c1', LYON, 1, 2), match_id: 'bout-b' }];

/** Nice's one member: her profile was anonymised, so her Person holds the pseudonym (A5). */
export const GP_KIM = 'gp-kim';
export const KIM = 'slot-kim';
const PSEUDONYM = pseudonymFor(GP_KIM);
const KIM_SLOT = {
  id: KIM,
  position: 1,
  person_id: 'person-kim',
  is_captain: false,
  retired_at: null,
  persons: {
    given_name: PSEUDONYM,
    family_name: '',
    global_person_id: GP_KIM,
    global_persons: profileEmbed(GP_KIM, PSEUDONYM, slugFor(GP_KIM), {
      account_deleted_at: '2026-11-20T10:00:00.000Z',
    }),
  },
};

const NICE = { ...TEAMS[1]!, id: 'team-nice', name: 'Nice', slug: 'nice', team_slots: [KIM_SLOT] };
/** Lyon and Paris (`TEAMS`) and Nice, Paris's opponent in F: the teams of the Team Open. */
const ALL_TEAMS = [...TEAMS, NICE].map((team) => ({ ...team, tournament_id: T }));
const ALL_SLOTS = [...SLOTS, { ...KIM_SLOT, team_id: 'team-nice', tournament_id: T }];

/** Lyon's member rows in place of `SLOTS`: on the roster read and in `team_slots` alike. */
const withLyonSlots = (slots: Record<string, unknown>[]) => ({
  teams: ALL_TEAMS.map((team) => (team.id === LYON ? { ...team, team_slots: slots } : team)),
  team_slots: [
    ...slots.map((row) => ({ ...row, team_id: LYON, tournament_id: T })),
    ...ALL_SLOTS.filter((row) => row.team_id !== LYON),
  ],
});

/** Lyon's row with its stored `out_status` (slice 8), on the roster read; none by default. */
const withLyonOut = <Team extends { id: string }>(teams: Team[], outStatus?: string) =>
  outStatus === undefined
    ? teams
    : teams.map((team) => (team.id === LYON ? { ...team, out_status: outStatus } : team));

/**
 * The doors and the tables; `tournamentStatus` is the Team Open's, `bouts` its bouts, `exchanges`
 * their hits, `lyonSlots` Lyon's member rows (`SLOTS` by default), `lyonOutStatus` Lyon's stored
 * `out_status` (slice 8; none by default).
 */
export function door({
  tournamentStatus = 'running',
  bouts = BOUTS,
  exchanges = EXCHANGES,
  lyonSlots,
  lyonOutStatus,
}: {
  tournamentStatus?: string;
  bouts?: Record<string, unknown>[];
  exchanges?: Record<string, unknown>[];
  lyonSlots?: Record<string, unknown>[];
  lyonOutStatus?: string;
} = {}) {
  const lyon = lyonSlots ? withLyonSlots(lyonSlots) : { teams: ALL_TEAMS, team_slots: ALL_SLOTS };
  const db = mockSupabase({
    // The link rule's tables (A5): Anna is known, Zoé is not.
    ...LINK_TABLES,
    events: {
      rows: [
        event('event-1', EVENT),
        event('event-test', TEST_EVENT, { event_kind: 'test' }),
        event('event-draft', 'draft-event', { status: 'draft' }),
      ],
    },
    tournaments: {
      rows: [
        tournament(T, 'event-1', TOURNAMENT, { name: 'Team Open', status: tournamentStatus }),
        tournament('t-solo', 'event-1', SOLO, { entrant_kind: 'individual' }),
        tournament('t-test', 'event-test', TOURNAMENT),
        tournament('t-draft-event', 'event-draft', TOURNAMENT),
        // Zoé's only entry beside her place on Lyon (`LINK_TABLES`).
        tournament('t-draft', 'event-1', 'draft-open', { status: 'draft' }),
      ],
    },
    teams: { rows: withLyonOut(lyon.teams, lyonOutStatus) },
    team_slots: { rows: lyon.team_slots },
    matches: { rows: bouts },
    exchanges: { rows: exchanges },
    match_score_corrections: { rows: [] },
    match_penalties: { rows: CARDS },
    organization_members: {
      rows: [{ organization_id: 'org-a', user_id: MEMBER, role: 'read_only' }],
    },
  });
  const scoring = new ScoringService(db as never, builtInResolver(), {} as never);
  const pricedSheets = vi.spyOn(scoring, 'pricedSheets');
  const orgs = new OrganizationsService({ service: db.service } as never);
  const service = new PublicTeamsService({ service: db.service } as never, orgs, scoring);
  return { db, controller: new PublicTeamsController(service), pricedSheets };
}
