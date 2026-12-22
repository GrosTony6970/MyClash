import { describe, it, expect } from 'vitest';
import {
  pickWeaponRating,
  ratingsByWeapon,
  normalizePersonName,
  buildNameRatingIndex,
  type RatingRow,
  type SnapshotFighter,
} from './weapon-rating';

const NOW = new Date('2026-06-10T00:00:00Z');
const recent = '2026-01-01';
const stale = '2020-01-01'; // > 2 years before NOW

function row(p: Partial<RatingRow>): RatingRow {
  return {
    weapon: 'Longsword',
    category: 'Open',
    rank: 1,
    weightedRating: 1500,
    lastCompeted: recent,
    ...p,
  };
}

describe('pickWeaponRating', () => {
  it('returns null for no rows or a weapon with no match', () => {
    expect(pickWeaponRating([], ['Longsword'], NOW)).toBeNull();
    expect(pickWeaponRating([row({ weapon: 'Rapier' })], ['Longsword'], NOW)).toBeNull();
  });

  it('matches the weapon case-insensitively and returns weightedRating + rank', () => {
    const out = pickWeaponRating(
      [row({ weapon: 'Longsword', weightedRating: 1583.4, rank: 42 })],
      ['longsword'],
      NOW,
    );
    expect(out).toEqual({ weightedRating: 1583.4, rank: 42 });
  });

  it('reads a row headed by any of the names, and the newest of them all wins', () => {
    const rows = [
      row({ weapon: 'Single Sidesword', weightedRating: 1400, lastCompeted: '2025-02-01' }),
      row({ weapon: 'Sidesword', weightedRating: 1620, rank: 12, lastCompeted: '2026-03-01' }),
      row({ weapon: 'Sabre', weightedRating: 1900, lastCompeted: '2026-05-01' }),
    ];
    expect(pickWeaponRating(rows, ['Sidesword', 'Single Sidesword'], NOW)).toEqual({
      weightedRating: 1620,
      rank: 12,
    });
    expect(pickWeaponRating(rows, ['Single Sidesword'], NOW)?.weightedRating).toBe(1400);
    expect(pickWeaponRating(rows, [], NOW)).toBeNull();
  });

  it('excludes stale (>2y) and missing-date rows', () => {
    expect(pickWeaponRating([row({ lastCompeted: stale })], ['Longsword'], NOW)).toBeNull();
    expect(pickWeaponRating([row({ lastCompeted: null })], ['Longsword'], NOW)).toBeNull();
  });

  // HEMA Ratings gives a month, stored as its first day: "December 2024" is 2024-12-01 (ruling 1510).
  it.each([
    ['2026-12-01T00:00:00Z', 1500],
    ['2026-12-02T00:00:00Z', 1500],
    ['2026-12-31T23:59:59Z', 1500],
    ['2027-01-01T00:00:00Z', null],
  ])('counts a rating of December 2024 to the end of December 2026 (%s)', (now, rating) => {
    const picked = pickWeaponRating(
      [row({ lastCompeted: '2024-12-01' })],
      ['Longsword'],
      new Date(now),
    );
    expect(picked?.weightedRating ?? null).toBe(rating);
  });

  it('picks the most recently competed row when several match', () => {
    const out = pickWeaponRating(
      [
        row({ weightedRating: 1400, rank: 99, lastCompeted: '2025-02-01' }),
        row({ weightedRating: 1620, rank: 12, lastCompeted: '2026-03-01' }),
      ],
      ['Longsword'],
      NOW,
    );
    expect(out).toEqual({ weightedRating: 1620, rank: 12 });
  });

  // Ruling 1508: the mixed rating always; the women's one only when there is no mixed one.
  describe("a Fighter with a mixed and a women's rating", () => {
    const mixed = row({
      category: "Mixed & Men's Steel Longsword",
      weightedRating: 1400,
      lastCompeted: '2025-02-01',
    });
    const womens = row({
      category: "Women's Steel Longsword",
      weightedRating: 1600,
      lastCompeted: '2026-05-01',
    });
    const picked = (...rows: RatingRow[]) =>
      pickWeaponRating(rows, ['Longsword'], NOW)?.weightedRating ?? null;

    it('gets the mixed one, though the other is newer, in either order', () => {
      expect(picked(mixed, womens)).toBe(1400);
      expect(picked(womens, mixed)).toBe(1400);
    });

    it("gets the women's one when it is alone, or when the mixed one is too old to count", () => {
      expect(picked(womens)).toBe(1600);
      expect(picked(womens, { ...mixed, lastCompeted: stale })).toBe(1600);
    });

    it('gets the newest of two mixed ones', () => {
      expect(picked(mixed, { ...mixed, weightedRating: 1450, lastCompeted: '2025-03-01' })).toBe(
        1450,
      );
    });

    // HEMA Ratings may word a category in a way we have not seen: only a mixed one goes first.
    it.each([
      ["Women's Open Steel Longsword"],
      ['Underrepresented Genders Steel Longsword'],
      ['Underrepresented Genders Steel Longsword (Open)'],
      [''],
    ])('puts "%s" after the mixed one', (category) => {
      expect(picked({ ...womens, category }, mixed)).toBe(1400);
    });

    it('reads "Open" as mixed', () => {
      expect(picked(womens, { ...mixed, category: 'Open' })).toBe(1400);
    });
  });

  it('allows a null rank', () => {
    expect(
      pickWeaponRating([row({ rank: null, weightedRating: 1500 })], ['Longsword'], NOW),
    ).toEqual({
      weightedRating: 1500,
      rank: null,
    });
  });
});

describe('ratingsByWeapon', () => {
  const catalog = [
    { name: 'Longsword', hemaNames: ['Longsword'] },
    { name: 'Rapier', hemaNames: ['Single Rapier'] },
    { name: 'Rapier & Dagger', hemaNames: ['Rapier and Dagger'] },
    { name: 'Sabre', hemaNames: [] },
  ];
  const shown = (rows: RatingRow[], weapons = catalog) =>
    ratingsByWeapon(rows, weapons, NOW).map(({ weapon, rating }) => [
      weapon,
      rating.weapon,
      rating.weightedRating,
    ]);

  it("puts each rating under the catalogue's name of its weapon", () => {
    expect(
      shown([
        row({ weapon: 'Single Rapier', weightedRating: 1500 }),
        row({ weapon: 'Rapier and Dagger', weightedRating: 1550 }),
      ]),
    ).toEqual([
      ['Rapier', 'Single Rapier', 1500],
      ['Rapier & Dagger', 'Rapier and Dagger', 1550],
    ]);
  });

  it('keeps a weapon the catalogue does not hold, under its own name', () => {
    expect(shown([row({ weapon: 'Rondel', weightedRating: 1300 })])).toEqual([
      ['Rondel', 'Rondel', 1300],
    ]);
    expect(shown([row({ weapon: 'Single Rapier' })], [])).toEqual([
      ['Single Rapier', 'Single Rapier', 1500],
    ]);
  });

  it('gives one rating per weapon, the one that draws read', () => {
    const womens = row({
      category: "Women's Steel Longsword",
      weightedRating: 1600,
      lastCompeted: '2026-05-01',
    });
    const old = row({ category: 'Mixed Steel Longsword', lastCompeted: stale });
    expect(shown([womens, row({ category: 'Mixed Steel Longsword' })])).toEqual([
      ['Longsword', 'Longsword', 1500],
    ]);
    expect(shown([old, womens])).toEqual([['Longsword', 'Longsword', 1600]]);
  });

  it('still shows a rating too old for a draw when there is no other', () => {
    expect(shown([row({ lastCompeted: stale, weightedRating: 1450 })])).toEqual([
      ['Longsword', 'Longsword', 1450],
    ]);
    expect(shown([row({ lastCompeted: null, weightedRating: 1440 })])).toEqual([
      ['Longsword', 'Longsword', 1440],
    ]);
  });
});

describe('normalizePersonName', () => {
  it('folds case + accents and is order-insensitive', () => {
    expect(normalizePersonName('Rémi Arquefer')).toBe(normalizePersonName('ARQUEFER  rémi'));
  });
  it('treats punctuation as separators consistently', () => {
    expect(normalizePersonName('Jean-François Bisaigre')).toBe(
      normalizePersonName('bisaigre jean francois'),
    );
  });
});

function fighter(p: Partial<SnapshotFighter> & { name: string }): SnapshotFighter {
  return { id: p.id ?? '1', name: p.name, ratings: p.ratings ?? [row({})] };
}

describe('buildNameRatingIndex', () => {
  it('indexes a uniquely-named, rated fighter by normalized name', () => {
    const idx = buildNameRatingIndex(
      [
        fighter({
          id: '1',
          name: 'Rémi Arquefer',
          ratings: [row({ weightedRating: 1583, rank: 7 })],
        }),
      ],
      ['Longsword'],
      NOW,
    );
    expect(idx.get(normalizePersonName('Remi Arquefer'))).toEqual({
      weightedRating: 1583,
      rank: 7,
    });
  });

  // One of the two is rated in Longsword. The person on the list may be the other one.
  it('drops a shared name when only one of the two is rated in this weapon', () => {
    const rated = fighter({ id: '1', name: 'John Smith' });
    const other = fighter({ id: '2', name: 'Smith John', ratings: [row({ weapon: 'Sabre' })] });
    const unrated = fighter({ id: '3', name: 'John Smith', ratings: [] });
    for (const list of [
      [rated, other],
      [other, rated],
      [rated, unrated],
    ]) {
      expect(buildNameRatingIndex(list, ['Longsword'], NOW).size).toBe(0);
    }
  });

  it('drops a normalized name shared by 2+ fighters (ambiguous)', () => {
    const idx = buildNameRatingIndex(
      [
        fighter({ id: '1', name: 'John Smith', ratings: [row({ weightedRating: 1500 })] }),
        fighter({ id: '2', name: 'John Smith', ratings: [row({ weightedRating: 1700 })] }),
      ],
      ['Longsword'],
      NOW,
    );
    expect(idx.has(normalizePersonName('John Smith'))).toBe(false);
  });

  it('excludes fighters with no rating for the weapon', () => {
    const idx = buildNameRatingIndex(
      [fighter({ name: 'Rapier Only', ratings: [row({ weapon: 'Rapier' })] })],
      ['Longsword'],
      NOW,
    );
    expect(idx.size).toBe(0);
  });
});
