/**
 * The world of Claude's registrations drafts in the draft engine (slice S6): the Lyon Open, its
 * Longsword Open with a cap of 8 and one Pool phase, and Léa, Tom and Ana on its roster. Test-only:
 * `apps/api/tsconfig.build.json` lists it by path.
 */
import type { SupabaseRow, TableSeed } from '../../common/testing/supabase-chain';
import { service, TOURNAMENT_1 } from './organizer-ai-assistant.harness';
import { draftRow, EVENT, seededWith } from './organizer-ai-assistant.row-drafts.fixtures';

const pid = (n: number) => `d0000000-0000-4000-8000-00000000000${n}`;
export const [LEA, TOM, ANA] = [pid(1), pid(2), pid(3)] as [string, string, string];
/** The draft as the tool saves it. */
export const ACTION = {
  kind: 'register',
  tournamentId: TOURNAMENT_1,
  name: 'Longsword Open',
  entrants: [
    { personId: LEA, name: 'Léa Roux', seed: 1 },
    { personId: TOM, name: 'Tom Berger' },
    { personId: ANA, name: 'Ana Costa' },
  ],
  skipped: [{ name: 'Paul Petit', reason: 'withdrawn' }],
  placesLeft: 5,
  poolsMade: false,
  bracketMade: false,
};

export const person = (
  id: string,
  given: string,
  family: string,
  event_id = EVENT,
): SupabaseRow => ({
  id,
  event_id,
  given_name: given,
  family_name: family,
  clubs: null,
});
export const ROSTER = [
  person(LEA, 'Léa', 'Roux'),
  person(TOM, 'Tom', 'Berger'),
  person(ANA, 'Ana', 'Costa'),
];
export const tournament = (over: SupabaseRow = {}): SupabaseRow => ({
  id: TOURNAMENT_1,
  event_id: EVENT,
  name: 'Longsword Open',
  status: 'published',
  entrant_kind: 'individual',
  max_participants: 8,
  ...over,
});
export const entry = (n: number, person_id: string, status = 'registered'): SupabaseRow => ({
  id: `r-${n}`,
  tournament_id: TOURNAMENT_1,
  person_id,
  status,
  seed: null,
});
/** Canned: the read of the seats filters on its embed, which a seeded table does not model. */
export const seats = (made: boolean): TableSeed => ({
  data: made ? [{ id: 's-1' }] : [],
  error: null,
});

export const tables = (over: Record<string, TableSeed> = {}): Record<string, TableSeed> => ({
  tournaments: { rows: [tournament()] },
  persons: { rows: ROSTER },
  registrations: { rows: [] },
  pool_members: seats(false),
  phases: { rows: [{ id: 'ph-pool', tournament_id: TOURNAMENT_1, type: 'pool' }] },
  ...over,
});
/** The Lyon Open with the draft waiting, and Marie's yes to it. */
export function yesTo(
  action: object,
  over: Record<string, TableSeed> = {},
  type = 'registrations_add',
) {
  const db = seededWith(tables(over), [draftRow(type, [action])]);
  return { db, apply: () => service().applyDraft(EVENT, 'draft-1', 'user-1') };
}
