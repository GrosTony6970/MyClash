/**
 * The referees of an Event as Claude's two drafts of them find it (slice S8), for the tests of the draft
 * engine and of the tools: the rows of its lists, and the owners as doubles. Test-only:
 * `apps/api/tsconfig.build.json` lists it by path. It imports vitest.
 *
 * Paul directs, on Saturday morning only. Marc is on the list with no role. Anna is on the Event, and was
 * a referee at the table before; Léo is on it too. Nina has no MyClash profile. Two people are called Jean
 * Martin: the one of Lyon AMHE is on the list, the one of Salle Test is not.
 */
import { vi } from 'vitest';
import type { SupabaseRow, TableSeed } from '../../common/testing/supabase-chain';

const pid = (n: number) => `d0000000-0000-4000-8000-0000000000${n}`;
export const [PAUL, MARC, ANNA, LEO, JEAN, OTHER_JEAN, NINA] = [
  pid(11),
  pid(12),
  pid(13),
  pid(14),
  pid(15),
  pid(16),
  pid(17),
] as [string, string, string, string, string, string, string];

const names = (given_name: string, family_name: string, club?: string) => ({
  given_name,
  family_name,
  clubs: club ? { name: club } : null,
});
const PEOPLE: Record<string, ReturnType<typeof names>> = {
  [PAUL]: names('Paul', 'Petit', 'Lyon AMHE'),
  [MARC]: names('Marc', 'Roux'),
  [ANNA]: names('Anna', 'Costa'),
  [LEO]: names('Léo', 'Blanc'),
  [JEAN]: names('Jean', 'Martin', 'Lyon AMHE'),
  [OTHER_JEAN]: names('Martin', 'Jean', 'Salle Test'),
};

export const onList = (eventId: string, id: string): SupabaseRow => ({
  event_id: eventId,
  person_id: id,
  global_persons: PEOPLE[id]!,
});
export const role = (eventId: string, id: string, skill: string): SupabaseRow => ({
  id: `${id}-${skill}`,
  event_id: eventId,
  person_id: id,
  role: skill,
  active: true,
});
const onEvent = (eventId: string, id: string, n: number): SupabaseRow => ({
  id: `f0000000-0000-4000-8000-0000000000${n}`,
  event_id: eventId,
  global_person_id: id,
  ...PEOPLE[id]!,
});

/** The rows a referee list draft reads at `eventId`; `over` replaces a table's. */
export function refereeTables(
  eventId: string,
  over: Record<string, TableSeed> = {},
): Record<string, TableSeed> {
  return {
    event_referees: { rows: [PAUL, MARC, JEAN].map((id) => onList(eventId, id)) },
    persons: {
      rows: [
        ...[PAUL, ANNA, LEO, JEAN, OTHER_JEAN].map((id, n) => onEvent(eventId, id, 20 + n)),
        {
          ...onEvent(eventId, LEO, 30),
          id: NINA,
          global_person_id: null,
          ...names('Nina', 'Vidal'),
        },
        // Another Event's: never found here.
        { ...onEvent('event-9', LEO, 31), ...names('Zoé', 'Faure') },
      ],
    },
    referee_qualifications: {
      rows: [
        role(eventId, PAUL, 'director'),
        role(eventId, ANNA, 'table'),
        role(eventId, JEAN, 'director'),
        role(eventId, JEAN, 'table'),
        role(eventId, JEAN, 'camera'),
        { ...role(eventId, MARC, 'director'), active: false },
        role('event-9', LEO, 'director'),
      ],
    },
    event_referee_tournaments: { rows: [] },
    event_referee_days: {
      rows: [
        {
          event_id: eventId,
          person_id: PAUL,
          day: '2026-03-14',
          from_minute: 540,
          to_minute: 720,
        },
      ],
    },
    ...over,
  };
}

const skill = (id: string, name: string, isHidden = false) => ({ id, name, isHidden });
export const SKILLS = [
  skill('director', 'Déclarant'),
  skill('assessor', 'Assesseur'),
  skill('table', 'Table'),
  skill('camera', 'Caméra', true),
];

/** The referee list's owner: Marc has two assignments, Jean one; the others none. */
export const qualifications = {
  listEventSkills: vi.fn(),
  listActiveEventSkills: vi.fn(),
  listEventReferees: vi.fn(),
  checkRemoveReferee: vi.fn(),
  removeEventReferee: vi.fn(),
  ensureEventReferee: vi.fn(),
  upsert: vi.fn(),
  updateAvailability: vi.fn(),
};
/** The referee board, asked how many assignments new days leave outside: none, unless a test says so. */
export const dutiesOutsideDays = vi.fn();
/** And what setting the referees of a Pool would do. */
export const checkPoolCrew = vi.fn();
/** The plan of auto-assign, and its write. */
export const checkAutoAssign = vi.fn();
export const applyPreview = vi.fn();
/** The lock of the referees, asked and done. */
export const refereeLock = {
  checkLock: vi.fn(),
  checkUnlock: vi.fn(),
  lock: vi.fn(),
  unlock: vi.fn(),
};
/** The roles of a Tournament's Pools: the three the Event shows, one place each. */
export const getPoolMatchRoleConfig = vi.fn();

export function resetReferees(): void {
  for (const call of Object.values(qualifications)) call.mockReset().mockResolvedValue(undefined);
  qualifications.listEventSkills.mockResolvedValue(SKILLS);
  qualifications.listActiveEventSkills.mockResolvedValue(SKILLS.filter((one) => !one.isHidden));
  const duties: Record<string, number> = { [MARC]: 2, [JEAN]: 1 };
  qualifications.checkRemoveReferee.mockImplementation(async (_event: string, id: string) => ({
    duties: duties[id] ?? 0,
  }));
  dutiesOutsideDays.mockReset().mockResolvedValue(new Map());
  checkPoolCrew.mockReset();
  checkAutoAssign.mockReset();
  for (const call of Object.values(refereeLock)) call.mockReset();
  applyPreview.mockReset().mockResolvedValue(undefined);
  getPoolMatchRoleConfig.mockReset().mockResolvedValue({
    roles: SKILLS.filter((one) => !one.isHidden).map(({ id, name }) => ({ id, displayName: name })),
    places: [['director'], ['assessor'], ['table']],
  });
}
