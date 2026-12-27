import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { contentOf, final, FINAL, shown } from './presentation-content.fixtures';
import { PRESENTATION_SELECT } from './presentation-content.service';

/**
 * What the big screen says of two teams (rulings 1827, 1838, 1839).
 *
 * The story: Lyon Blades in red, of three numbers, against Dijon Sabres in blue. The line-up is blind, and
 * Lyon declared the Order 3, 1, 2. The rows of the roster are in that very order, so an answer that did
 * not sort them would tell it. Everybody is invented.
 */

const reported = vi.hoisted(() => vi.fn());
vi.mock('../../common/observability/sentry', () => ({ captureApiException: reported }));

beforeEach(() => reported.mockClear());
afterEach(() => vi.restoreAllMocks());

const LYON = 'team-lyon';
const DIJON = 'team-dijon';

const slot = (position: number | null, personId: string | null, over: SupabaseRow = {}) => ({
  id: `slot-${personId ?? 'nobody'}`,
  position,
  person_id: personId,
  is_captain: false,
  retired_at: null,
  persons: null,
  ...over,
});

const team = (id: string, name: string, slots: SupabaseRow[]): SupabaseRow => ({
  id,
  tournament_id: 't-today',
  name,
  slug: id,
  size: 3,
  seed: null,
  color: null,
  logo_url: null,
  out_status: null,
  team_slots: slots,
});
const TEAMS = [
  team(LYON, 'Lyon Blades', [
    slot(3, 'p-cara'),
    slot(1, 'p-anna'),
    slot(2, 'p-ben'),
    slot(null, 'p-reserve'),
    slot(2, 'p-left', { retired_at: '2026-12-26T10:00:00Z' }),
  ]),
  // Number 2 has no name.
  team(DIJON, 'Dijon Sabres', [slot(3, 'p-zoe'), slot(2, null), slot(1, 'p-yann')]),
];

const human = (id: string, given: string | null, family: string, photo?: string) => ({
  id,
  given_name: given,
  family_name: family,
  email: `${id}@mail.test`,
  global_persons: photo === undefined ? null : { photo_url: photo },
});
const HUMANS = [
  human('p-cara', 'Cara', 'Morel', 'https://photos.test/cara.webp'),
  human('p-anna', 'Anna', 'Verdier', 'https://photos.test/anna.webp'),
  human('p-ben', 'Maria Luisa', 'Conti'),
  human('p-reserve', 'Rosa', 'Reserve', 'https://photos.test/rosa.webp'),
  human('p-left', 'Dan', 'Roux', 'https://photos.test/dan.webp'),
  human('p-yann', null, 'Yann', 'https://photos.test/yann.webp'),
  human('p-zoe', 'Zoé', 'Lambert'),
];

/** The final, its two sides teams. */
const teamFinal = (over: SupabaseRow = {}) =>
  final({
    red_registration_id: null,
    blue_registration_id: null,
    red: null,
    blue: null,
    red_team_id: LYON,
    blue_team_id: DIJON,
    red_team: {
      id: LYON,
      name: 'Lyon Blades',
      color: 'black',
      logo_url: 'https://logos.test/lyon.png',
    },
    blue_team: { id: DIJON, name: 'Dijon Sabres', color: null, logo_url: null },
    ...over,
  });

/** A finished bout of two teams of the Tournament. */
const fought = (id: string, red: string, blue: string, winner: string | null, over = {}) => ({
  id,
  status: 'completed',
  started_at: '2026-12-27T09:00:00Z',
  end_reason: null,
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: red,
  blue_team_id: blue,
  winner_registration_id: null,
  winner_team_id: winner,
  ...over,
});
const FOUGHT = [
  fought('m-1', LYON, DIJON, LYON),
  // Dijon was red that time.
  fought('m-2', DIJON, LYON, LYON),
  fought('m-3', DIJON, LYON, DIJON),
  // A draw: they met, and nobody won.
  fought('m-4', LYON, DIJON, null),
  // Given before its Start: it was not fought.
  fought('m-5', LYON, DIJON, LYON, { started_at: null, end_reason: 'forfeit' }),
  fought('m-6', LYON, 'team-paris', LYON),
];

/** Lyon's: number 3 comes on first. */
const ORDER = [3, 1, 2].map((position, at) => ({
  id: `o-${at}`,
  match_id: FINAL,
  team_id: LYON,
  place: at + 1,
  position,
  voided: false,
}));

const contentOfTeams = (row = teamFinal(), bouts: SupabaseRow[] = FOUGHT, teams = TEAMS) =>
  contentOf(row, {
    matches: { rows: [row, ...bouts] },
    teams: { rows: teams },
    persons: { rows: HUMANS },
    match_orders: { rows: ORDER },
  });

const LYON_SAYS = {
  kind: 'team',
  name: 'Lyon Blades',
  colour: 'black',
  logoUrl: 'https://logos.test/lyon.png',
  boutsWon: { won: 3, fought: 5 },
  members: [
    {
      number: 1,
      givenName: 'Anna',
      familyName: 'Verdier',
      photoUrl: 'https://photos.test/anna.webp',
    },
    { number: 2, givenName: 'Maria Luisa', familyName: 'Conti', photoUrl: null },
    {
      number: 3,
      givenName: 'Cara',
      familyName: 'Morel',
      photoUrl: 'https://photos.test/cara.webp',
    },
  ],
};
const DIJON_SAYS = {
  kind: 'team',
  name: 'Dijon Sabres',
  colour: null,
  logoUrl: null,
  boutsWon: { won: 1, fought: 4 },
  members: [
    { number: 1, givenName: '', familyName: 'Yann', photoUrl: 'https://photos.test/yann.webp' },
    { number: 3, givenName: 'Zoé', familyName: 'Lambert', photoUrl: null },
  ],
};

describe('two teams', () => {
  it('says the name, the colour, the logo, the bouts won, the named numbers and the meetings', async () => {
    // Strictly: no text, no rank, no medals and no rate (ruling 1838), not even an empty one.
    expect(await contentOfTeams().service.ofBout(FINAL)).toStrictEqual({
      shown: true,
      red: LYON_SAYS,
      blue: DIJON_SAYS,
      met: { red: 2, blue: 1, times: 4 },
    });
  });

  it('puts no id and no email on the wire', async () => {
    const wire = JSON.stringify(await contentOfTeams().service.ofBout(FINAL));
    expect(wire).not.toMatch(/"\w*id"|(team|slot|p|m|gp)-\w|@/i);
    expect(wire).toContain('Verdier');
  });

  it('has ten members at most', async () => {
    const people = Array.from({ length: 11 }, (_, at) =>
      human(`p-${at + 1}`, 'Ana', `No${at + 1}`),
    );
    const eleven = team(
      LYON,
      'Lyon Blades',
      people.map(({ id }, at) => slot(at + 1, id)),
    );
    const world = contentOf(teamFinal(), {
      teams: { rows: [eleven, TEAMS[1]!] },
      persons: { rows: people },
    });
    const { red } = shown(await world.service.ofBout(FINAL));
    const numbers = red.kind === 'team' ? red.members.map(({ number }) => number) : [];
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('two teams that never met, one of them with nothing fought', async () => {
    const world = contentOfTeams(teamFinal(), [fought('m-6', LYON, 'team-paris', LYON)]);
    const { red, blue, met } = shown(await world.service.ofBout(FINAL));
    expect(met).toBeNull();
    expect(red.boutsWon).toEqual({ won: 1, fought: 1 });
    expect(blue).not.toHaveProperty('boutsWon');
  });
});

/** The line-up is blind: until the reveal, nobody outside a team knows its Order (ruling 1839). */
describe('the declared Order', () => {
  it('is in no read, and no read asks whether there is one', async () => {
    const { service, db } = contentOfTeams();
    await service.ofBout(FINAL);
    expect([...new Set(queriedTables(db.from))].sort()).toEqual(['matches', 'persons', 'teams']);
    const selects = ['matches', 'persons', 'teams'].flatMap((table) => selectsFor(db.from, table));
    expect(selects.join()).not.toMatch(/order|blind|line_?up/i);
  });

  it('is not in the answer: the members come by number, whatever order the rows have', async () => {
    const told = await contentOfTeams().service.ofBout(FINAL);
    for (const order of [
      [0, 1, 2],
      [2, 1, 0],
    ]) {
      const [lyon, dijon] = TEAMS;
      const slots = lyon!['team_slots'] as SupabaseRow[];
      const shuffled = {
        ...lyon,
        team_slots: [...order.map((at) => slots[at]), ...slots.slice(3)],
      };
      const world = contentOfTeams(teamFinal(), FOUGHT, [shuffled, dijon!]);
      expect(await world.service.ofBout(FINAL)).toStrictEqual(told);
    }
    expect(JSON.stringify(told)).not.toMatch(/order|blind|line_?up/i);
  });

  it('nor is it told by a declared pair that is not there', async () => {
    const told = shown(await contentOfTeams().service.ofBout(FINAL));
    const none = contentOf(teamFinal(), {
      matches: { rows: [teamFinal(), ...FOUGHT] },
      teams: { rows: TEAMS },
      persons: { rows: HUMANS },
      match_orders: { rows: [] },
    });
    expect(await none.service.ofBout(FINAL)).toStrictEqual(told);
  });
});

describe('the reads behind two teams', () => {
  it('names each column, and asks for these two teams and their named numbers alone', async () => {
    const { service, db, fighters, headToHead, ratings } = contentOfTeams();
    await service.ofBout(FINAL);

    expect(PRESENTATION_SELECT).toContain(
      ',red_team:teams!matches_red_team_id_fkey(id,name,color,logo_url),blue_team:teams!matches_blue_team_id_fkey(id,name,color,logo_url)',
    );
    // The roster is read page by page, until a page is empty.
    const page = ['id', [LYON, DIJON]];
    expect(filtersFor(db.from, 'teams', 'in')).toEqual([page, page]);
    expect(selectsFor(db.from, 'persons')).toEqual([
      'id, given_name, family_name, global_persons(photo_url)',
    ]);
    // No Reserve, and nobody who left.
    expect(filtersFor(db.from, 'persons', 'in')).toEqual([
      ['id', ['p-yann', 'p-zoe', 'p-anna', 'p-ben', 'p-cara']],
    ]);
    expect(selectsFor(db.from, 'matches')).toEqual([
      PRESENTATION_SELECT,
      'status, started_at, end_reason, red_registration_id, blue_registration_id, red_team_id, blue_team_id, winner_registration_id, winner_team_id',
    ]);
    expect(filtersFor(db.from, 'matches', 'or')).toEqual([
      [`red_team_id.in.(${LYON},${DIJON}),blue_team_id.in.(${LYON},${DIJON})`],
    ]);
    // A team has no rank, no medals and no career (ruling 1838).
    for (const read of [
      fighters.getCareerForFighter,
      fighters.manualMedalsOf,
      headToHead.ofBout,
      ratings.resolveWeaponRatings,
    ]) {
      expect(read).not.toHaveBeenCalled();
    }
  });

  it('the bouts are read once for all who ask, and the members each time: a last change shows', async () => {
    const { service, db } = contentOfTeams();
    await service.ofBout(FINAL);
    await service.ofBout(FINAL);
    const reads = queriedTables(db.from);
    // The bout itself twice, and the bouts of the two teams once.
    expect(reads.filter((table) => table === 'matches')).toHaveLength(3);
    expect(reads.filter((table) => table === 'persons')).toHaveLength(2);
  });

  it.each([
    ['running', { status: 'running' }],
    ['locked', { locked_at: '2026-12-27T16:00:00Z' }],
    ['waiting for its blue team', { blue_team_id: null, blue_team: null }],
  ])('a bout that is %s starts none of them', async (_name, over) => {
    const { service, db } = contentOfTeams(teamFinal(over));
    expect(await service.ofBout(FINAL)).toEqual({ shown: false });
    expect(queriedTables(db.from)).toEqual(['matches']);
  });

  it.each(['teams', 'persons'])(
    '%s that cannot be read: no member, and the rest is said',
    async (table) => {
      quietFailedCalls();
      const world = contentOfTeams();
      failCall(world.db.from, { table, verb: 'select' });
      const { red, blue, met } = shown(await world.service.ofBout(FINAL));
      expect(red).toStrictEqual({ ...LYON_SAYS, members: [] });
      expect(blue).toStrictEqual({ ...DIJON_SAYS, members: [] });
      expect(met).toEqual({ red: 2, blue: 1, times: 4 });
      expect(reported).toHaveBeenCalledTimes(1);
      const [error, tags] = reported.mock.calls[0] as [Error, object];
      expect(error.message).toMatch(/^the members of the two teams /);
      expect(tags).toEqual({ door: 'matches/presentation' });
    },
  );

  it('bouts that cannot be read: the names and the members, with no number', async () => {
    quietFailedCalls();
    const world = contentOfTeams();
    failCall(world.db.from, { table: 'matches', verb: 'select', nth: 2 });
    const { red, met } = shown(await world.service.ofBout(FINAL));
    const { boutsWon: _won, ...noBouts } = LYON_SAYS;
    expect(red).toStrictEqual(noBouts);
    expect(met).toBeNull();
  });
});
