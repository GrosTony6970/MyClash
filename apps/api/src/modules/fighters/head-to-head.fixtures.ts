import { mockSupabase, type TableSeed } from '../../common/testing/supabase-chain';

/**
 * Martin and Dupont over seeded tables, for the reads of head-to-head and its two doors. They met
 * once, in the public FAL 2025 (`met`): 7-5 for Martin. Every case adds to it, so "nothing to show"
 * always hides a bout that would show.
 */
export const MARTIN = 'gp-martin';
export const DUPONT = 'gp-dupont';
/** Entered in FAL 2025 too: his bouts against either are not theirs. */
export const THIRD = 'gp-third';
export const MEMBER = 'a0000000-0000-4000-8000-000000000001';

const event = (slug: string, start_date: string, over: Row = {}) => ({
  id: `e-${slug}`,
  organization_id: 'org-a',
  name: slug.toUpperCase(),
  slug,
  start_date,
  status: 'completed',
  event_kind: 'standard',
  ...over,
});
type Row = Record<string, unknown>;

const TOURNAMENTS: Record<string, Row> = {
  fal: { status: 'completed', events: event('fal', '2025-03-14') },
  club: { status: 'completed', events: event('club', '2025-04-01', { event_kind: 'club' }) },
  'draft-tournament': { status: 'draft', events: event('open', '2025-05-01') },
  'draft-event': { status: 'published', events: event('draft', '2025-06-01', { status: 'draft' }) },
  'test-event': {
    status: 'running',
    events: event('test', '2025-07-01', { event_kind: 'test' }),
  },
};
export type TournamentKey = 'fal' | 'club' | 'draft-tournament' | 'draft-event' | 'test-event';

/** An entry, under the id `<tournament>:<profile>`. The dotted key is what the double filters on. */
export const entry = (tournament: TournamentKey, profileId: string): Row => ({
  id: `${tournament}:${profileId}`,
  tournament_id: tournament,
  'persons.global_person_id': profileId,
  persons: { global_person_id: profileId },
  tournaments: { name: 'Longsword Open', weapon: 'longsword', ...TOURNAMENTS[tournament] },
});

/** A completed bout, red against blue, won 7-5 by red. */
export const bout = (
  id: string,
  tournament: TournamentKey,
  red: string | null,
  blue: string | null,
  over: Row = {},
): Row => ({
  id,
  status: 'completed',
  red_registration_id: red && `${tournament}:${red}`,
  blue_registration_id: blue && `${tournament}:${blue}`,
  winner_registration_id: red && `${tournament}:${red}`,
  red_score: 7,
  blue_score: 5,
  end_reason: null,
  started_at: '2025-03-14T09:00:00+00:00',
  scheduled_at: '2025-03-14T09:00:00+00:00',
  created_at: '2025-03-13T09:00:00+00:00',
  updated_at: '2025-03-14T09:05:00+00:00',
  // The sides read's embeds, and the visibility read's.
  red: red && { persons: { global_person_id: red } },
  blue: blue && { persons: { global_person_id: blue } },
  phases: { tournaments: TOURNAMENTS[tournament] },
  ...over,
});

export const profile = (id: string, name: string, over: Row = {}): Row => ({
  id,
  display_name: name,
  slug: name.toLowerCase(),
  claimed_by_user_id: `user-of-${id}`,
  made_outside_roster: false,
  deleted_at: null,
  merged_into_id: null,
  account_deleted_at: null,
  ...over,
});

/** Known only through a draft Tournament's roster: hidden from the public (ruling 174). */
export const HIDDEN = { claimed_by_user_id: null };

export interface World {
  martin?: Row;
  dupont?: Row;
  entries?: Row[];
  bouts?: Row[];
}

/** The seeded tables. `HIDDEN` profiles have one roster row, of the draft Event. */
export function worldOf({ martin, dupont, entries = [], bouts = [] }: World = {}) {
  const tables: Record<string, TableSeed> = {
    global_persons: {
      rows: [
        profile(MARTIN, 'Martin', martin),
        profile(DUPONT, 'Dupont', dupont),
        profile(THIRD, 'Third'),
      ],
    },
    persons: {
      rows: [MARTIN, DUPONT].map((id) => ({
        id: `p-${id}`,
        event_id: 'e-draft',
        global_person_id: id,
      })),
    },
    events: { rows: [event('draft', '2025-06-01', { status: 'draft' })] },
    tournaments: { rows: [] },
    team_slots: { rows: [] },
    event_referees: { rows: [] },
    event_instructors: { rows: [] },
    registrations: {
      rows: [entry('fal', MARTIN), entry('fal', DUPONT), entry('fal', THIRD), ...entries],
    },
    matches: { rows: [bout('met', 'fal', MARTIN, DUPONT), ...bouts] },
    organization_members: {
      rows: [{ organization_id: 'org-a', user_id: MEMBER, role: 'read_only' }],
    },
  };
  return mockSupabase(tables);
}
