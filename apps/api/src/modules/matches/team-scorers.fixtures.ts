import { mockSupabase } from '../../common/testing/supabase-chain';
import { builtInResolver } from './built-in-resolver.fixtures';
import { BOUT, hit, storedBout } from './scoring.service.corrections.fixtures';
import { ScoringService } from './scoring.service';
import { fighterSlugsOf } from '../teams/team-member-links';
import { scorerNamesOf, stampedSlotIds } from './team-scorer-names';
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

/** Anna's and Zoé's Global Persons (slice 4 plan, A5); Ben and Chloé have none. */
export const GP_ANNA = 'gp-anna';
export const GP_ZOE = 'gp-zoe';

/** A live Global Person, as a member's Person embeds it: `{ id, name, slug }` and `over`. */
export const profileEmbed = (id: string, name: string, slug: string, over = {}) => ({
  id,
  display_name: name,
  slug,
  clubs: null,
  deleted_at: null,
  merged_into_id: null,
  account_deleted_at: null,
  ...over,
});

const PROFILES: Record<string, ReturnType<typeof profileEmbed>> = {
  [ANNA]: profileEmbed(GP_ANNA, 'Anna Martin', 'anna-martin'),
  [ZOE]: profileEmbed(GP_ZOE, 'Zoé Martin', 'zoe-martin'),
};

const person = (slotId: string, given: string) => ({
  given_name: given,
  family_name: 'Martin',
  global_person_id: PROFILES[slotId]?.id ?? null,
  global_persons: PROFILES[slotId] ?? null,
});

/** A member's row of Lyon, as the roster read embeds it. */
const slot = (id: string, position: number | null, given: string | null, over = {}) => ({
  id,
  position,
  person_id: given === null ? null : `person-${id}`,
  is_captain: false,
  retired_at: null,
  persons: given === null ? null : person(id, given),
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

/** Every member row, as `team_slots` holds it, its Person and her Global Person embedded. */
export const SLOTS = LYON_SLOTS.map(({ is_captain: _captain, ...row }) => ({
  ...row,
  team_id: LYON,
  tournament_id: 'tournament-1',
}));

/** The read of the members' Global Persons (`fighterSlugsOf`), pinned: the mocks ignore it. */
export const LINK_SELECT =
  'id, persons(global_person_id, global_persons(display_name, slug, clubs(name, city), ' +
  'deleted_at, merged_into_id, account_deleted_at))';

/**
 * What the link rule reads (`publiclyKnownProfileIds`): the Paris Open, published. Anna is known
 * through her place on its roster. Zoé left Lyon: her only other entry is in a draft Tournament,
 * so the public may not know of her.
 */
export const LINK_TABLES = {
  global_persons: {
    rows: [GP_ANNA, GP_ZOE].map((id) => ({
      id,
      claimed_by_user_id: null,
      made_outside_roster: false,
    })),
  },
  persons: {
    rows: [
      { id: `person-${ANNA}`, event_id: 'event-1', global_person_id: GP_ANNA },
      { id: `person-${ZOE}`, event_id: 'event-1', global_person_id: GP_ZOE },
    ],
  },
  events: {
    rows: [{ id: 'event-1', status: 'published', organization_id: 'org-a', event_kind: null }],
  },
  tournaments: {
    rows: [
      { id: 'tournament-1', event_id: 'event-1', status: 'running' },
      { id: 't-draft', event_id: 'event-1', status: 'draft' },
    ],
  },
  registrations: {
    rows: [{ person_id: `person-${ZOE}`, tournament_id: 't-draft', status: 'registered' }],
  },
  event_referees: { rows: [] },
  event_instructors: { rows: [] },
};

/** The scorer and the tables around one or more bouts; `slots` is `team_slots`. */
export function setupSheets(
  bouts: Record<string, unknown>[],
  sheet: Record<string, unknown>[],
  cards: Record<string, unknown>[] = [],
  teams: Record<string, unknown>[] = TEAMS,
  slots: Record<string, unknown>[] = SLOTS,
  corrections: Record<string, unknown>[] = [],
) {
  const db = mockSupabase({
    matches: { rows: bouts },
    exchanges: { rows: sheet },
    match_score_corrections: { rows: corrections },
    match_penalties: { rows: cards },
    teams: { rows: teams },
    team_slots: { rows: slots },
    ...LINK_TABLES,
  });
  const service = new ScoringService(db as never, builtInResolver(), {} as never);
  /**
   * The answer of the route for `matchId`, built as the route builds it. These bouts are no
   * series of duels: their list is null (the route's duel list: `team-scorers.duels.test.ts`).
   */
  const answer = async (matchId = BOUT) => {
    const [found] = await service.pricedSheets([matchId]);
    if (!found) throw new Error(`no sheet for ${matchId}`);
    const names = await scorerNamesOf(db.service as never, [found]);
    const slugs = await fighterSlugsOf(db as never, stampedSlotIds([found]));
    return boutScorersOf(found, names, slugs, null);
  };
  return { db, service, answer };
}
