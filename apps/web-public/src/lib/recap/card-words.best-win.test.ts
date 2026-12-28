import { describe, expect, it } from 'vitest';
import { bestWin, faceOf, facesIn, recapOf, scoreLine, stage, stringsOf } from './recap.fixtures';

describe('the best win', () => {
  it('has the score with an en dash, the Pool and the day on the Event’s clock', () => {
    expect(faceOf(bestWin())).toMatchObject({
      kicker: 'Best win',
      big: '7–2',
      sentence: 'Pool 3, on Saturday',
      detail: 'Longsword',
    });
    expect(faceOf(bestWin(), 'fr').sentence).toBe('Pool 3, samedi');
    const newYork = recapOf([bestWin({ at: '2026-12-13T03:00:00Z' })], {
      event: { timezone: 'America/New_York' },
    });
    expect(facesIn(newYork)[1]!.sentence).toBe('Pool 3, on Saturday');
  });

  it.each([
    [{ stage: stage({ token: 'S3' }) }, 'Swiss Round 3, on Saturday'],
    [{ stage: stage({ token: 'LB2' }) }, 'Losers Round 2, on Saturday'],
    [{ stage: stage({ token: 'F', bronze: true }) }, 'Bronze Match, on Saturday'],
    [{ stage: stage({ token: 'QF' }), at: null }, 'Quarter Final'],
    [{ stage: null }, 'On 12 December'],
    [{ stage: null, at: null }, 'Longsword'],
    [{ stage: null, at: null, weapon: null }, ''],
  ])('says of %o "%s"', (over, sentence) => {
    expect(faceOf(bestWin(over)).sentence).toBe(sentence);
  });

  it('says the weapon once', () => {
    expect(faceOf(bestWin({ stage: null, at: null })).detail).toBe('');
  });

  it('names her team, and not the other one', () => {
    expect(faceOf(bestWin({ team: 'Les Cèdres' })).detail).toBe('Longsword · With Les Cèdres');
    expect(faceOf(bestWin({ team: 'Les Cèdres', weapon: null })).detail).toBe('With Les Cèdres');
  });

  it.each(['en', 'fr'] as const)(
    'never says "points" in %s: it can be rounds or duels',
    (locale) => {
      const face = faceOf(bestWin({ team: 'Les Cèdres' }), locale);
      expect([...stringsOf(face), face.alt].join(' ')).not.toMatch(/point/i);
    },
  );
});

describe('the line of the score', () => {
  const netted = bestWin();

  it('is there for a deductive bout, and ends on the printed score', () => {
    const { line } = faceOf(netted);
    expect(line).toEqual({ hers: [0, 2, 2, 3, 5, 5, 7], other: [0, 0, 1, 1, 1, 2, 2] });
  });

  it('counts a card on the side that got it', () => {
    const penalties = [
      { sequence: 7, occurredAt: '2026-12-12T09:40:00Z', side: 'blue' as const, scoreDelta: -1 },
    ];
    const { line } = faceOf(bestWin({ other: 1, line: scoreLine({ penalties }) }));
    expect(line?.hers.at(-1)).toBe(7);
    expect(line?.other.at(-1)).toBe(1);
  });

  it('is left out when its last point is not the printed score', () => {
    expect(faceOf(bestWin({ hers: 8 })).line).toBeNull();
    expect(faceOf(bestWin({ other: 3 })).line).toBeNull();
  });

  it('is left out when the server gave none', () => {
    expect(faceOf(bestWin({ line: null })).line).toBeNull();
  });
});
