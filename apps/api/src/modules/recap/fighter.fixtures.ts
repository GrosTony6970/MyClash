// Léa Fontaine's bouts at the "Open des Deux Rives" as the cards of a Fighter read them, for the tests of
// `modules/recap`. It imports the other fixtures (vitest), so it is named in tsconfig.build.json's exclude list.
import { TF_v1_1_0_0 } from '@myclash/rulesets';
import type { RecapAnswer, RecapCard } from '@myclash/types/recap';
import { vi } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { PrivacyService } from '../persons/privacy.service';
import type { HerBoutRow, HerEntryRow, HitRow, MetRow } from './fighter-reads';
import { eventRow, onlySelected, OPEN, openTables, tournament } from './recap.fixtures';
import { RecapPartsService } from './recap-parts.service';
import { RecapService } from './recap.service';

/** An entry of hers in a completed Tournament; its id is `r-` and the weapon. */
export const entryIn = (weapon: string, status = 'checked_in'): HerEntryRow => ({
  id: `r-${weapon.toLowerCase()}`,
  status,
  tournaments: {
    ...tournament(`t-${weapon.toLowerCase()}`, 'completed'),
    name: `${weapon} Open`,
    weapon,
  },
});
export const LONGSWORD = entryIn('Longsword');
export const SABRE = entryIn('Sabre');

/** A bout's copy of its rules: TF_v1, to five points. */
export const rules = (matchFormat: object = {}, afterblowMode = 'full') => ({
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  ruleset_config: { matchFormat: { pointCap: 5, ...matchFormat } },
  scoring_config_json: { afterblowMode },
});

/**
 * A Pool bout of the longsword that she fought in red, on 26 December at 09:00, with this score, hers first: the
 * larger one won.
 */
export const fought = (
  id: string,
  [hers, other]: [number, number],
  over: Partial<HerBoutRow> = {},
): HerBoutRow => ({
  id,
  red_registration_id: LONGSWORD.id,
  blue_registration_id: '0pp0-entry',
  winner_registration_id: hers === other ? null : hers > other ? LONGSWORD.id : '0pp0-entry',
  red_score: hers,
  blue_score: other,
  started_at: '2026-12-26T09:00:00Z',
  scheduled_at: '2026-12-26T08:50:00Z',
  end_reason: null,
  match_number_label: 'L1-P03-M01',
  red_round_wins: 0,
  blue_round_wins: 0,
  current_round: 1,
  phases: { type: 'pool', config_json: {} },
  pools: { name: 'Pool 3' },
  bracket_slots: null,
  swiss_rounds: null,
  red_team_id: null,
  blue_team_id: null,
  winner_team_id: null,
  match_rules: rules(),
  ...over,
});

/** What makes it a bout of a bracket, by its round. */
export const inBracket = (
  round: number,
  config: Record<string, unknown> = { bracketSize: 8 },
  type: 'single_elim' | 'double_elim' = 'single_elim',
): Partial<HerBoutRow> => ({
  phases: { type, config_json: config },
  pools: null,
  bracket_slots: { round, position: 1 },
});

/** What makes it a best of 3 that she won, by the rounds won, hers first: the score is then the last round's. */
export const inRounds = (hers: number, other: number): Partial<HerBoutRow> => ({
  winner_registration_id: LONGSWORD.id,
  red_round_wins: hers,
  blue_round_wins: other,
  match_rules: rules({ bestOf: { pool: 3, bracket: 3, finals: 3 } }),
});

/** What makes her the blue side, on the same score. */
export const asBlue = (row: HerBoutRow): HerBoutRow => ({
  ...row,
  red_registration_id: row.blue_registration_id,
  blue_registration_id: row.red_registration_id,
  red_score: row.blue_score,
  blue_score: row.red_score,
  red_round_wins: row.blue_round_wins,
  blue_round_wins: row.red_round_wins,
});

/** A clean hit of one point by red, at four seconds. */
export const hit = (sequence: number, over: Partial<HitRow> = {}): HitRow => ({
  id: `x-${over.match_id ?? 'm-pool'}-${sequence}`,
  match_id: 'm-pool',
  sequence,
  type: 'clean',
  occurred_at: `2026-12-26T09:0${sequence}:00Z`,
  clock_time_ms: 4_000 * sequence,
  first_striker_color: 'red',
  first_strike_value: 1,
  afterblow_value: null,
  ...over,
});

/** The person of an opponent's entry; `profile` null is a person of the roster alone. */
export const met = (
  entryId: string,
  profile: string | null,
  club: string | null = 'Lyon AMHE',
): MetRow => ({
  id: entryId,
  persons: {
    id: `p-${entryId}`,
    global_person_id: profile,
    clubs: club === null ? null : { name: club },
  },
});

/** A row of `registrations` as the table holds it, with what every read of it embeds. */
export const registration = (
  id: string,
  personId: string,
  profileId: string | null,
  of: SupabaseRow,
  person: SupabaseRow = {},
): SupabaseRow => ({
  id,
  person_id: personId,
  status: 'checked_in',
  tournaments: of,
  persons: { id: personId, global_person_id: profileId, clubs: { name: 'Lyon AMHE' }, ...person },
  // The column of the embed that a read filters on.
  'persons.global_person_id': profileId,
});

const at = (event = eventRow()) => ({
  id: event.id,
  status: event.status,
  event_kind: event.event_kind,
  start_date: event.start_date,
});
export const longswordAt = (event = eventRow(), id = 't-longsword', status = 'completed') => ({
  id,
  name: 'Longsword Open',
  weapon: 'Longsword',
  status,
  events: at(event),
});

/** Marc Petit, whom no answer may name: each of his ids starts with `0pp0`. */
const MARC = { given_name: 'Marc', family_name: 'Petit', email: 'marc.petit@mail.test' };

/** When the bouts of these fixtures were last written. */
export const LAST_WRITE = '2026-12-26T16:30:00+00:00';

/** The bout as the table holds it. */
export const played = (row: HerBoutRow, tournamentId = 't-longsword'): SupabaseRow => ({
  ...row,
  status: 'completed',
  ended_at: '2026-12-26T09:20:00Z',
  updated_at: LAST_WRITE,
  // The column of the embed that a read filters on.
  'phases.tournament_id': tournamentId,
});
const BOUTS = [
  played(fought('m-pool', [3, 1])),
  played(fought('m-quarter', [0, 5], { ...inBracket(1), started_at: '2026-12-26T14:00:00Z' })),
];

const entered = (row: HitRow, voided = false): SupabaseRow => ({ ...row, voided });
const HITS = [
  entered(hit(1)),
  entered(hit(2, { first_striker_color: 'blue' })),
  entered(hit(3, { first_strike_value: 2 })),
  entered(hit(4, { first_strike_value: 3 }), true),
  entered(hit(1, { match_id: 'm-quarter', first_striker_color: 'blue', first_strike_value: 5 })),
];

const LEA = {
  id: 'p-lea',
  event_id: OPEN,
  claimed_by_user_id: 'u-lea',
  given_name: 'Léa',
  family_name: 'Fontaine',
  clubs: { name: 'Salle des Deux Rives' },
  global_persons: { photo_url: '/storage/v1/lea.webp' },
};

/**
 * The Event on 26 December in the evening, as the tables hold it. Léa fought two bouts of the longsword against
 * Marc Petit, a Pool bout won 3–1 and a quarter-final lost 0–5, and nothing else: her part is over.
 */
export function fighterTables() {
  const tables = openTables();
  tables.events.rows = [{ ...eventRow(), name: 'Open des Deux Rives' }];
  tables.persons.rows = [{ ...LEA }];
  tables.registrations.rows = [
    registration('r-longsword', 'p-lea', 'gp-lea', longswordAt()),
    registration('0pp0-entry', '0pp0-person', '0pp0-profile', longswordAt(), MARC),
  ];
  tables.matches.rows = [...BOUTS];
  tables.exchanges.rows = [...HITS];
  tables.team_slots.rows = [];
  tables.teams.rows = [];
  tables.referee_assignments.rows = [];
  tables.workshop_enrollments.rows = [];
  tables.workshop_instructors.rows = [];
  const none = () => ({ rows: [] as SupabaseRow[] });
  return {
    ...tables,
    match_penalties: none(),
    match_score_corrections: none(),
    level_picks: none(),
  };
}

type Tables = ReturnType<typeof fighterTables>;

/** She is on the roster, and that is all. */
export function foughtNothing(tables: Tables): void {
  tables.registrations.rows = [];
  tables.matches.rows = [];
  tables.exchanges.rows = [];
}

const EVENING = new Date('2026-12-26T19:00:00Z');

/**
 * The service over these tables, asked on the evening of 26 December.
 * `whole`: the double answers each row whole, names and all, and not only the columns asked for.
 */
export function recapWorld(
  change: (tables: Tables) => void = () => undefined,
  { whole = false } = {},
) {
  const tables = fighterTables();
  change(tables);
  const db = mockSupabase(tables);
  if (!whole) onlySelected(db.from);
  const placements = {
    of: vi.fn(async (_id: string, _over: boolean, _lastChange?: string) => ({
      decided: true,
      byEntrantId: new Map([
        ['r-longsword', { place: 12, totalRanked: 42, resultKind: 'pool' }],
        ['team-rives', { place: 12, totalRanked: 12, resultKind: 'pool' }],
      ]),
    })),
  };
  const rulesets = { resolve: vi.fn(async (): Promise<unknown> => TF_v1_1_0_0) };
  const service = new RecapService(
    db as never,
    new RecapPartsService(db as never),
    placements as never,
    rulesets as never,
    new PrivacyService(db as never),
  );
  const recapOf = (userId = 'u-lea', eventId = OPEN) => service.recapOf(userId, eventId, EVENING);
  return { db, placements, rulesets, service, recapOf };
}

export const readyOf = (answer: RecapAnswer) => {
  if (!answer.ready) throw new Error('no recap');
  return answer;
};
export const cardOf = <Kind extends RecapCard['kind']>(answer: RecapAnswer, kind: Kind) =>
  readyOf(answer).cards.find(
    (card): card is Extract<RecapCard, { kind: Kind }> => card.kind === kind,
  );
export const kindsOf = (answer: RecapAnswer) => readyOf(answer).cards.map(({ kind }) => kind);
