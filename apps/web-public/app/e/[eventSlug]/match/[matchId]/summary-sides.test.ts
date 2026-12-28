import { describe, expect, it } from 'vitest';
import type { MatchSummary } from './match-row';
import { summaryOnSides } from './summary-sides';

/** A side's name, and all that the summary says of that side, goes with the side (ruling 1982). The page: `colour-swap.test.tsx`. */
const team = (name: string) => ({
  size: 3,
  members: [{ teamSlotId: `slot-${name}`, position: 1, name }],
});
const COMMON = {
  roundCode: 'LSW-P1-M1',
  matchLabel: 'L1-P1-M01',
  eventTimezone: 'Europe/Paris',
  referees: ['Rita Ref'],
  bestOf: 1,
  phaseType: 'pool' as const,
  matchFormat: null,
  scoringConfig: null,
  tournamentSlug: 'longsword-open',
};
const CEDRES = {
  SideId: 'team-cedres',
  Name: 'Les Cèdres',
  Club: 'Lyon',
  Colour: 'teal',
  LogoUrl: 'https://cdn.test/cedres.png',
  TeamSlug: 'les-cedres',
  Team: team('Anna Roussel'),
};
const CYGNES = {
  SideId: 'team-cygnes',
  Name: 'Les Cygnes noirs',
  Club: 'Dijon',
  Colour: 'violet',
  LogoUrl: 'https://cdn.test/cygnes.png',
  TeamSlug: 'les-cygnes-noirs',
  Team: team('Tom Mercier'),
};
const NOBODY = {
  Name: '',
  Club: null,
  Colour: null,
  LogoUrl: null,
  TeamSlug: null,
  Team: null,
};
const on = (colour: 'red' | 'blue', side: object) =>
  Object.fromEntries(Object.entries(side).map(([field, value]) => [`${colour}${field}`, value]));
const summaryOf = (red: object, blue: object, more: object = {}) =>
  ({ ...COMMON, ...on('red', red), ...on('blue', blue), ...more }) as unknown as MatchSummary;

const sides = (redSideId: string | null, blueSideId: string | null) => ({ redSideId, blueSideId });

const READ = summaryOf(CEDRES, CYGNES, {
  matchWeapons: { red: ['Sabre'], blue: [null, 'Dagger'] },
});

describe('the summary on the sides that the bout has now', () => {
  it('moves everything of a side when the two are exchanged, and nothing else', () => {
    const swapped = summaryOnSides(READ, sides('team-cygnes', 'team-cedres'));
    expect(swapped).toEqual(
      summaryOf(CYGNES, CEDRES, { matchWeapons: { red: [null, 'Dagger'], blue: ['Sabre'] } }),
    );
    expect(summaryOnSides(swapped, sides('team-cedres', 'team-cygnes'))).toEqual(READ);
  });

  it('knows nothing of another side, and keeps the one it knows, on either colour', () => {
    expect(summaryOnSides(READ, sides('team-cedres', 'team-other'))).toEqual(
      summaryOf(
        CEDRES,
        { ...NOBODY, SideId: 'team-other' },
        { matchWeapons: { red: ['Sabre'], blue: [] } },
      ),
    );
    expect(summaryOnSides(READ, sides('team-other', 'team-cedres'))).toEqual(
      summaryOf({ ...NOBODY, SideId: 'team-other' }, CEDRES, {
        matchWeapons: { red: [], blue: ['Sabre'] },
      }),
    );
  });

  it('a side that nobody has yet, and then has: no name, and not that of the side that waits', () => {
    const waits = summaryOf(CEDRES, { ...NOBODY, SideId: null });
    expect(summaryOnSides(waits, sides('team-cedres', 'team-cygnes'))).toMatchObject({
      redName: 'Les Cèdres',
      blueName: '',
      blueTeam: null,
    });
    expect(summaryOnSides(READ, sides('team-cedres', null))).toMatchObject({
      redName: 'Les Cèdres',
      blueName: '',
    });
  });

  it('is the very same one for the same sides, and when the summary does not say its sides', () => {
    expect(summaryOnSides(READ, sides('team-cedres', 'team-cygnes'))).toBe(READ);
    const { redSideId: _red, blueSideId: _blue, ...old } = READ;
    expect(summaryOnSides(old, sides('team-cygnes', 'team-cedres'))).toBe(old);
  });

  it('leaves weapons that could not be read, or that the bout has not, as they are', () => {
    const unread = { ...READ, matchWeapons: 'unknown' as const };
    expect(summaryOnSides(unread, sides('team-cygnes', 'team-cedres')).matchWeapons).toBe(
      'unknown',
    );
    const { matchWeapons: _weapons, ...none } = READ;
    expect(summaryOnSides(none, sides('team-cygnes', 'team-cedres'))).not.toHaveProperty(
      'matchWeapons',
    );
  });
});
