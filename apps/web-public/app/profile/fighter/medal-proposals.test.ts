import { describe, expect, it } from 'vitest';
import { alreadyOnProfile, startsTicked } from './medal-proposals';
import { proposalOf } from './medal-import.fixtures';
import type { MedalFormRow } from './profile-form';

const row = (patch: Partial<MedalFormRow> = {}): MedalFormRow => ({
  competition: 'Open de Test',
  year: '2025',
  rank: 1,
  weapon: 'Longsword',
  ...patch,
});

const keys = (...args: Parameters<typeof alreadyOnProfile>) => [...alreadyOnProfile(...args)];

describe('alreadyOnProfile', () => {
  it('finds the medal whose year, rank, weapon and competition are the ones of a row', () => {
    expect(keys([proposalOf()], [row()], {})).toEqual(['1|A']);
    for (const other of [
      row({ year: '2024' }),
      row({ rank: 2 }),
      row({ weapon: 'Sabre' }),
      row({ competition: 'Open de Test 2' }),
      row({ year: '' }),
    ]) {
      expect(keys([proposalOf()], [other], {}), JSON.stringify(other)).toEqual([]);
    }
  });

  it('reads case, accents and the spaces around a name as the same', () => {
    const proposal = proposalOf({ competition: 'Trophée Inventé', weapon: 'Rapier & Dagger' });
    const typed = row({ competition: ' trophee INVENTE ', weapon: 'Rapier and dagger' });
    expect(keys([proposal], [typed], {})).toEqual(['1|A']);
  });

  it('counts copies: a row accounts for one proposal, two rows for two', () => {
    const twice = [proposalOf(), proposalOf({ key: '1|B', division: "Women's Steel Longsword" })];
    expect(keys(twice, [row()], {})).toEqual(['1|A']);
    expect(keys(twice, [row(), row()], {})).toEqual(['1|A', '1|B']);
  });

  it('a medal with no weapon follows the weapon picked for it', () => {
    const proposal = proposalOf({ weapon: null });
    expect(keys([proposal], [row(), row({ weapon: '' })], {})).toEqual([]);
    expect(keys([proposal], [row()], { '1|A': 'Longsword' })).toEqual(['1|A']);
    expect(keys([proposal], [row()], { '1|A': 'Sabre' })).toEqual([]);
  });

  it('a pick never takes the row of a medal whose weapon is known', () => {
    const first = proposalOf({ weapon: null });
    const second = proposalOf({ key: '1|B' });
    expect(keys([first, second], [row()], { '1|A': 'Longsword' })).toEqual(['1|B']);
  });
});

describe('startsTicked', () => {
  it('only a sure medal, with its weapon, that MyClash does not count already', () => {
    expect(startsTicked(proposalOf())).toBe(true);
    expect(startsTicked(proposalOf({ sure: false }))).toBe(false);
    expect(startsTicked(proposalOf({ mayCountFromMyClash: true }))).toBe(false);
    expect(startsTicked(proposalOf({ weapon: null }))).toBe(false);
  });
});
