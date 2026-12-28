// The final of the Longsword Open, Anna Verdier in red against Chloé Marchand in blue, for the tests of
// what the big screen says of them. It imports the Supabase double (vitest), so it is named in
// tsconfig.build.json's exclude list.
import type { Presentation } from '@myclash/types/presentation';
import { vi } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { KeptPlacementsService } from '../tournament-placement/kept-placements.service';
import { PresentationContentService } from './presentation-content.service';
import { PresentationNumbersService } from './presentation-numbers.service';

export const FINAL = 'm-final';
export const ANNA = 'gp-anna';
export const CHLOE = 'gp-chloe';

/** Known only through a draft Event's roster: hidden from the public (ruling 174). */
export const HIDDEN = 'gp-hidden';

export const profile = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  photo_url: `https://photos.test/${id === ANNA ? 'anna' : 'chloe'}.webp`,
  hema_ratings_id: id === ANNA ? '112233' : '445566',
  presentation_text: id === ANNA ? 'Never late.' : 'Second of 2025, first of 2026?',
  deleted_at: null,
  merged_into_id: null,
  account_deleted_at: null,
  // Never asked for: the walk over the answer looks for them.
  email: 'anna@mail.test',
  bio: 'A long life story',
  ...over,
});

/** What `publiclyKnownProfileIds` reads: Anna and Chloé have a public page, `HIDDEN` has none. */
export const KNOWN_PROFILES = {
  global_persons: {
    rows: [
      { id: ANNA, claimed_by_user_id: 'u-anna', made_outside_roster: false },
      { id: CHLOE, claimed_by_user_id: null, made_outside_roster: true },
      { id: HIDDEN, claimed_by_user_id: null, made_outside_roster: false },
    ],
  },
  persons: { rows: [{ id: 'p-hidden', event_id: 'ev-draft', global_person_id: HIDDEN }] },
  events: {
    rows: [{ id: 'ev-draft', organization_id: 'org-1', status: 'draft', event_kind: 'standard' }],
  },
  event_referees: { rows: [] },
  event_instructors: { rows: [] },
};

/** An Event's Person, linked to its profile. */
export const person = (over: SupabaseRow = {}): SupabaseRow => ({
  id: 'p-anna',
  email: 'anna@mail.test',
  given_name: 'Anna',
  family_name: 'Verdier',
  hema_ratings_id: null,
  presentation_text: null,
  presentation_text_hidden: false,
  clubs: { name: 'Lyon Longsword', logo_url: 'https://logos.test/lyon.png' },
  global_persons: profile(ANNA),
  ...over,
});
export const chloe = (over: SupabaseRow = {}) =>
  person({
    id: 'p-chloe',
    given_name: 'Chloé',
    family_name: 'Marchand',
    clubs: { name: 'Dijon AMHE', logo_url: null },
    global_persons: profile(CHLOE),
    ...over,
  });

/** The final as its read holds it: waiting, both Fighters known. */
export const final = (over: SupabaseRow = {}): SupabaseRow => ({
  ...bout('scheduled', {}),
  id: FINAL,
  winner_registration_id: null,
  started_at: null,
  locked_at: null,
  phases: {
    type: 'single_elim',
    config_json: { bracketSize: 8 },
    tournaments: { weapon: 'Longsword', presentation_from: 'finals' },
  },
  bracket_slots: { round: 3, position: 1 },
  red: { id: 'reg-anna', persons: person() },
  blue: { id: 'reg-chloe', persons: chloe() },
  ...over,
});

/** A bout of the two in the Tournament, won by Anna. */
function bout(status: string, over: SupabaseRow): SupabaseRow {
  return {
    status,
    started_at: '2026-12-27T09:00:00Z',
    end_reason: null,
    red_registration_id: 'reg-anna',
    blue_registration_id: 'reg-chloe',
    red_team_id: null,
    blue_team_id: null,
    winner_registration_id: 'reg-anna',
    winner_team_id: null,
    ...over,
  };
}

/** The Tournament so far: Anna won two bouts of three, Chloé lost the one she fought. */
const FOUGHT = [
  bout('completed', { id: 'm-1' }),
  bout('completed', { id: 'm-2', blue_registration_id: 'reg-bruno' }),
  bout('completed', {
    id: 'm-3',
    blue_registration_id: 'reg-bruno',
    winner_registration_id: 'reg-bruno',
  }),
];

/** The bouts the profile counts, and the Tournaments of each. */
const CAREERS: Record<string, { matches: number; wins: number; tournaments: string[] }> = {
  [ANNA]: { matches: 50, wins: 34, tournaments: ['t-2022', 't-2023', 't-2024', 't-today'] },
  [CHLOE]: { matches: 9, wins: 9, tournaments: ['t-2022', 't-today'] },
};

/** A decided ranking, its places by profile (the real one: by Registration). */
export const rankingWith = (places: Record<string, number>) => ({
  decided: true,
  byEntrantId: new Map(Object.entries(places).map(([id, place]) => [id, { place }])),
});
const NOT_DECIDED = { ...rankingWith({}), decided: false };

/** A career as the real one is built: a Tournament whose ranking fails has no place, and no word of it. */
async function careerOf(
  id: string,
  _query: object,
  { placesOf }: { placesOf: (tournament: string) => Promise<ReturnType<typeof rankingWith>> },
) {
  const { matches, wins, tournaments } = CAREERS[id]!;
  const tournamentPlacements: Array<{ place: number | null }> = [];
  for (const tournament of tournaments) {
    const ranking = await placesOf(tournament).catch(() => NOT_DECIDED);
    tournamentPlacements.push({ place: ranking.byEntrantId.get(id)?.place ?? null });
  }
  return { stats: { overall: { matches, wins } }, tournamentPlacements };
}
const MANUAL: Record<string, object[]> = { [ANNA]: [{ rank: 2 }, { rank: 5 }], [CHLOE]: [] };

/** The sources of the numbers, as doubles: each has its own tests. */
function sourcesOf() {
  const rankings: Record<string, ReturnType<typeof rankingWith>> = {
    't-2022': rankingWith({ [ANNA]: 1, [CHLOE]: 5 }),
    't-2023': rankingWith({ [ANNA]: 3 }),
    't-2024': rankingWith({ [ANNA]: 4 }),
    't-today': NOT_DECIDED,
  };
  const placements = { getTournamentPlacements: vi.fn(async (id: string) => rankings[id]!) };
  const fighters = {
    getCareerForFighter: vi.fn(careerOf),
    manualMedalsOf: vi.fn(async (id: string) => MANUAL[id]),
  };
  const headToHead = {
    ofBout: vi.fn(async (_id: string): Promise<object> => ({
      shown: true,
      nameA: 'Anna Verdier',
      nameB: 'Chloé Marchand',
      count: { meetings: 3, winsA: 2, winsB: 1, draws: 0, doubleLosses: 0 },
      lines: [{ matchId: 'm-old' }],
    })),
  };
  const ratings = {
    resolveWeaponRatings: vi.fn(
      async (_ids: string[], _names: string[], weapons: readonly string[]) =>
        new Map([
          [
            weapons[0],
            {
              byId: new Map([
                ['112233', { weightedRating: 1500, rank: 112 }],
                ['445566', { weightedRating: 1400, rank: null }],
              ]),
              byName: new Map([['anna verdier', { weightedRating: 1, rank: 1 }]]),
            },
          ],
        ]),
    ),
  };
  return { fighters, headToHead, ratings, placements, rankings };
}

/** `row` is the bout as it is read; `tables` replaces what the tables hold. */
export function contentOf(
  row: SupabaseRow = final(),
  tables: Record<string, { rows: SupabaseRow[] }> = {},
) {
  const rows = [row, ...FOUGHT];
  const profiles = KNOWN_PROFILES.global_persons.rows.map((known) => ({ ...known }));
  const db = mockSupabase({
    matches: { rows },
    ...KNOWN_PROFILES,
    global_persons: { rows: profiles },
    persons: {
      rows: profiles.map(({ id }) => ({
        id: `p-${id}`,
        event_id: 'ev-draft',
        global_person_id: id,
      })),
    },
    ...tables,
  });
  const sources = sourcesOf();
  const numbers = new PresentationNumbersService(
    db as never,
    sources.fighters as never,
    sources.headToHead as never,
    sources.ratings as never,
    new KeptPlacementsService(sources.placements as never),
  );
  const service = new PresentationContentService(db as never, numbers);
  /** The organiser corrects the bout: the next read holds this row. */
  const correct = (over: SupabaseRow) => void (rows[0] = { ...rows[0], ...over });
  /** From now on this profile is known through a draft Event's roster alone. */
  const closeProfile = (id: string) =>
    void Object.assign(
      profiles.find((known) => known.id === id)!,
      {
        claimed_by_user_id: null,
        made_outside_roster: false,
      },
    );
  return { service, db, ...sources, correct, closeProfile };
}

/** What the screen says of Anna. */
export const RED = {
  kind: 'fighter',
  givenName: 'Anna',
  familyName: 'Verdier',
  photoUrl: 'https://photos.test/anna.webp',
  club: { name: 'Lyon Longsword', logoUrl: 'https://logos.test/lyon.png' },
  text: 'Never late.',
  boutsWon: { won: 2, fought: 3 },
  hemaRank: 112,
  medals: 3,
  winRate: 68,
};
/** Nine bouts, no medal and a rating with no rank: only the bouts of the day are a number of hers. */
export const BLUE = {
  kind: 'fighter',
  givenName: 'Chloé',
  familyName: 'Marchand',
  photoUrl: 'https://photos.test/chloe.webp',
  club: { name: 'Dijon AMHE', logoUrl: null },
  text: 'Second of 2025, first of 2026?',
  boutsWon: { won: 0, fought: 1 },
};
export const MET = { red: 2, blue: 1, times: 3 };

/** The two sides of an answer that shows something. */
export const shown = (answer: Presentation) => {
  if (!answer.shown) throw new Error('nothing to show');
  return answer;
};
