import { mockSupabase } from '../../common/testing/supabase-chain';
import { builtInResolver } from './built-in-resolver.fixtures';
import { BOUT, hit, storedBout } from './scoring.service.corrections.fixtures';
import { ScoringService } from './scoring.service';
import { scorerNamesOf } from './team-scorer-names';
import { boutScorersOf } from './team-scorers';

/**
 * "Who scored" on the server (slice 4 plan, A3): Lyon (red) against Paris (blue), teams of 3.
 * Lyon names Anna (1), Ben (2) and Chloé (a Reserve, captain); Zoé held number 3 and left the team
 * (retired); one member was force-deleted (ruling 1181). Paris names nobody (ruling 723).
 */
export { BOUT, hit };
export const LYON = 'team-lyon';
export const PARIS = 'team-paris';
export const ANNA = 'slot-anna';
export const BEN = 'slot-ben';
export const CHLOE = 'slot-chloe';
export const ZOE = 'slot-zoe';
export const GONE = 'slot-gone';

/** The rules of a TF_v1 bout of `bestOf` rounds, first to 15; `format` changes the format. */
export const tfRules = (bestOf = 1, format: Record<string, unknown> = {}) => ({
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  ruleset_config: {
    matchFormat: {
      pointCap: 15,
      bestOf: { pool: bestOf, bracket: bestOf, finals: bestOf },
      levelAtTime: {
        pool: [{ kind: 'draw' }],
        bracket: [{ kind: 'sudden_death' }],
        finals: [{ kind: 'sudden_death' }],
      },
      ...format,
    },
  },
  scoring_config_json: { afterblowMode: 'full' },
});

/** Generic: every hit is worth 2, an afterblow counts as a clean hit. */
export const GENERIC_RULES = {
  ruleset_code: 'Generic_PointsCap',
  ruleset_version: '1.1.0',
  ruleset_config: { pointValues: { hit: 2 } },
  scoring_config_json: {},
};

/** Lyon (red) against Paris (blue), finished. */
export const teamBout = (over: Record<string, unknown> = {}) =>
  storedBout({
    red_registration_id: null,
    blue_registration_id: null,
    red_team_id: LYON,
    blue_team_id: PARIS,
    red_team: { size: 3 },
    blue_team: { size: 3 },
    winner_registration_id: null,
    winner_team_id: LYON,
    red_round_wins: 0,
    blue_round_wins: 0,
    match_rules: tfRules(),
    ...over,
  });

/** Lyon's stamp `[member row, number]` (a null row: a number with no name) and Paris's number. */
export type LyonStamp = [string | null, number] | null;

/** A hit as the table holds it, with its stamps (0297). */
export const stamped = <Row extends object>(row: Row, lyon: LyonStamp, paris: number | null) => ({
  ...row,
  red_team_slot_id: lyon?.[0] ?? null,
  red_position: lyon?.[1] ?? null,
  blue_team_slot_id: null,
  blue_position: paris,
});

/** A clean hit of `color` for `value` in `round`, Lyon's `lyon` and Paris's number 1 on. */
export const onPiste = (
  seq: number,
  color: 'red' | 'blue',
  value: number,
  lyon: LyonStamp,
  round = 1,
) => stamped({ ...hit(seq, color, value), round_number: round }, lyon, 1);

/** A live card of `delta` on `teamId`, given in `round`. */
export const teamCard = (id: string, teamId: string, delta: number, round = 1) => ({
  id,
  match_id: BOUT,
  registration_id: null,
  team_id: teamId,
  score_delta: delta,
  round_number: round,
  voided: false,
});

const person = (given: string) => ({
  given_name: given,
  family_name: 'Martin',
  global_person_id: null,
});

/** A member's row of Lyon, as the roster read embeds it. */
const slot = (id: string, position: number | null, given: string | null, over = {}) => ({
  id,
  position,
  person_id: given === null ? null : `person-${id}`,
  is_captain: false,
  retired_at: null,
  persons: given === null ? null : person(given),
  ...over,
});

const LYON_SLOTS = [
  slot(ANNA, 1, 'Anna'),
  slot(BEN, 2, 'Ben'),
  slot(CHLOE, null, 'Chloé', { is_captain: true }),
  slot(ZOE, 3, 'Zoé', { retired_at: '2026-12-01T10:00:00Z' }),
  slot(GONE, 3, null),
];

const team = (id: string, name: string, slots: unknown[]) => ({
  id,
  tournament_id: 'tournament-1',
  name,
  slug: name.toLowerCase(),
  size: 3,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: slots,
});

export const TEAMS = [team(LYON, 'Lyon', LYON_SLOTS), team(PARIS, 'Paris', [])];

/** Every member row, as `team_slots` holds it. */
export const SLOTS = LYON_SLOTS.map(({ is_captain: _captain, persons, ...row }) => ({
  ...row,
  team_id: LYON,
  persons: persons && { given_name: persons.given_name, family_name: persons.family_name },
}));

/** The scorer and the tables around one or more bouts. */
export function setupSheets(
  bouts: Record<string, unknown>[],
  sheet: Record<string, unknown>[],
  cards: Record<string, unknown>[] = [],
  teams: Record<string, unknown>[] = TEAMS,
) {
  const db = mockSupabase({
    matches: { rows: bouts },
    exchanges: { rows: sheet },
    match_penalties: { rows: cards },
    teams: { rows: teams },
    team_slots: { rows: SLOTS },
  });
  const service = new ScoringService(db as never, builtInResolver(), {} as never);
  /** The answer of the route for `matchId`, built as the route builds it. */
  const answer = async (matchId = BOUT) => {
    const [found] = await service.pricedSheets([matchId]);
    if (!found) throw new Error(`no sheet for ${matchId}`);
    return boutScorersOf(found, await scorerNamesOf(db.service as never, [found]));
  };
  return { db, service, answer };
}
