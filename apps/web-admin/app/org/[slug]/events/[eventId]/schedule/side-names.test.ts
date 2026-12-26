import { describe, expect, it } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import type { BoutSideSource } from '@myclash/types';
import { namedSides } from './side-names';

const en = createTranslator(getMessages('en'));
const fr = createTranslator(getMessages('fr'));
const bout = (redSource: BoutSideSource | null, blueSource: BoutSideSource | null = null) => ({
  redFighterName: null,
  blueFighterName: null,
  redSource,
  blueSource,
});
const names = (row: ReturnType<typeof bout>, t: typeof en) =>
  namedSides([row], t).map((named) => [named.redFighterName, named.blueFighterName])[0];

describe('a side of a bracket bout with nobody on it', () => {
  it('says who it waits for, in the reader’s language', () => {
    const semi = bout({ kind: 'winner_of', ref: 'R1P1' }, { kind: 'loser_of', ref: 'R1P2' });
    expect(names(semi, en)).toEqual(['Winner of R1P1', 'Loser of R1P2']);
    expect(names(semi, fr)).toEqual(['Vainqueur de R1P1', 'Perdant de R1P2']);
    const seeded = bout({ kind: 'seed', ref: '3' });
    expect(names(seeded, en)).toEqual(['Seed 3', null]);
    expect(names(seeded, fr)).toEqual(['Tête de série 3', null]);
  });

  it('leaves a known Fighter alone', () => {
    const known = { ...bout({ kind: 'winner_of', ref: 'R1P1' }), redFighterName: 'Alex' };
    expect(namedSides([known], en)[0]!.redFighterName).toBe('Alex');
  });
});
