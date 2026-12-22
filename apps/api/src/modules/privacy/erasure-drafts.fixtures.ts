/**
 * Paul Martin and the drafts of the Events they are in, for the tests of ruling 1067. The ids are uuids, as
 * a draft holds them: an id that is none names nobody.
 */
import type { RecordedWrite, SupabaseRow } from '../../common/testing/supabase-chain';
import { PERSONAL, VERIFIED, liveErasure, type Call } from './erasure-live.fixtures';
import { pseudonymFor } from './erasure-redaction';

const id = (n: number) => `3b1f6c1e-0a55-4c2e-9a10-${String(n).padStart(12, '0')}`;

export const PAUL = 'u-paul';
/** Their roster row at Event 1, their profile, and their Registration. */
export const ROW = id(1);
export const PROFILE = id(2);
export const ENTRY = id(3);
/** Somebody else of the same name on the same roster. */
export const NAMESAKE = id(4);
/** A Person of theirs that an organiser deleted: no row has it. */
export const DELETED = id(5);
export const LAST_ROW = id(6);
export const NAMESAKE_PROFILE = id(7);
export const MARKER = pseudonymFor(PROFILE);

export const DRAFTS = 'organizer_ai_assistant_drafts';
export const THEN = '2026-12-01T10:00:00.123456+00:00';
export const OPEN = { status: 'ready', applied_at: null };

export const NAME = { given_name: 'Paul', family_name: 'Martin' };

export const entrant = (personId: string, name = 'Paul Martin') => ({
  personId,
  name,
  club: 'Lyon',
});
export const register = (...entrants: unknown[]) => [
  { kind: 'register', name: 'Longsword Open', entrants, skipped: [] },
];
export const addPeople = (...people: unknown[]) => [{ kind: 'add_people', people, skipped: [] }];

export const draft = (
  id: string,
  event_id: string,
  actions: unknown,
  more: SupabaseRow = {},
): SupabaseRow => ({
  id,
  event_id,
  draft_type: 'people_add',
  status: 'applied',
  applied_at: THEN,
  updated_at: THEN,
  proposed_actions_json: actions,
  people_emails: null,
  error: null,
  ...more,
});

const PAUL_ON_ROSTER: SupabaseRow = {
  ...PERSONAL,
  ...NAME,
  id: ROW,
  event_id: 'e-1',
  global_person_id: PROFILE,
  claimed_by_user_id: PAUL,
};
const NAMESAKE_ON_ROSTER: SupabaseRow = {
  ...PAUL_ON_ROSTER,
  id: NAMESAKE,
  global_person_id: NAMESAKE_PROFILE,
  claimed_by_user_id: null,
  hema_ratings_id: null,
};
const PAUL_PROFILE: SupabaseRow = {
  id: PROFILE,
  claimed_by_user_id: PAUL,
  merged_into_id: null,
  display_name: 'Paul Martin',
  ...NAME,
};

/** Paul on Event 1 by a roster row, and on the referee list of Event 2 with no Person there. */
export function world(
  drafts: SupabaseRow[],
  after?: (call: Call) => void,
  theirs: { row?: SupabaseRow; profile?: SupabaseRow } = {},
) {
  const rows = drafts.map((row) => ({ ...row }));
  const paul: SupabaseRow = { ...PAUL_ON_ROSTER, ...theirs.row };
  const persons: SupabaseRow[] = [paul, { ...NAMESAKE_ON_ROSTER }];
  const erasure = liveErasure(
    {
      global_persons: [
        { ...PAUL_PROFILE, ...theirs.profile },
        { ...PAUL_PROFILE, id: NAMESAKE_PROFILE, claimed_by_user_id: null },
      ],
      persons,
      others: {
        registrations: [{ id: ENTRY, person_id: ROW }],
        event_referees: [{ event_id: 'e-2', person_id: PROFILE }],
        referee_qualifications: [{ event_id: 'e-3', person_id: PROFILE }],
      },
      drafts: rows,
    },
    after,
    { ...VERIFIED, data: { email: 'paul@example.test', email_confirmed_at: THEN } },
  );
  const find = (id: string) => rows.find((row) => row['id'] === id)!;
  return {
    ...erasure,
    paul,
    persons,
    rows,
    find,
    actionsOf: (id: string) => find(id)['proposed_actions_json'],
  };
}
export type World = ReturnType<typeof world>;

export const nameWrites = (writes: RecordedWrite[]) =>
  writes.filter(({ row }) => 'proposed_actions_json' in ((row ?? {}) as SupabaseRow));

/** Both erasures, each with the counts of its receipt. */
export const DOORS = [
  ['an account deletion', (w: World) => w.service.redactSubject(PAUL)],
  ['an anonymisation', async (w: World) => (await w.service.anonymiseGlobalPerson(PROFILE)).counts],
] as const;
