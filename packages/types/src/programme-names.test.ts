import { describe, expect, it } from 'vitest';
import { blockName, blockNameWords, namesItself, type NamedBlock } from './programme-names';

/**
 * S4, ruling 85: a block is named at display. Léa reads Marie's French Event in English: the lunch
 * bar says "Lunch break", the Longsword's Pools block "Longsword — Pools". A name Marie typed stays
 * as she typed it.
 */
const block = (over: Partial<NamedBlock>): NamedBlock => ({
  blockType: 'competition',
  label: null,
  nameKind: null,
  competitionPhase: 'pool',
  competitionRound: 1,
  ...over,
});
const t = (key: string, params: Record<string, string | number> = {}) =>
  `${key}${Object.keys(params).length ? JSON.stringify(params) : ''}`;

describe('blockNameWords', () => {
  it('a typed name is shown as typed', () => {
    expect(blockNameWords(block({ label: 'Opening ceremony' }), 'Longsword')).toEqual({
      text: 'Opening ceremony',
    });
  });

  it('an unnamed bar is named by its kind', () => {
    const bar = (nameKind: NamedBlock['nameKind']) =>
      blockName(block({ blockType: 'break', nameKind, competitionPhase: null }), null, t);
    expect(bar('lunch')).toBe('common.programme.blockNames.lunch');
    expect(bar('break')).toBe('common.programme.blockNames.break');
    expect(bar('registration')).toBe('common.programme.blockNames.registration');
    expect(bar('referee_meeting')).toBe('common.programme.blockNames.refereeMeeting');
  });

  // Review MINOR 7 of S4: round 1 read "Longsword — Pools" beside "Longsword — Pools, round 2".
  it('round 1 says its round when the Tournament has more than one pool round', () => {
    expect(blockName(block({ competitionRounds: 2 }), 'Longsword', t)).toBe(
      'common.programme.blockNames.poolsRound{"tournament":"Longsword","round":1}',
    );
    expect(blockName(block({ competitionRound: 3, competitionRounds: 3 }), 'Longsword', t)).toBe(
      'common.programme.blockNames.poolsRound{"tournament":"Longsword","round":3}',
    );
    expect(blockName(block({ competitionRounds: 1 }), 'Longsword', t)).toBe(
      'common.programme.blockNames.pools{"tournament":"Longsword"}',
    );
  });

  it('a competition block by its Tournament and part; round 1 of one round says no round', () => {
    expect(blockName(block({}), 'Longsword', t)).toBe(
      'common.programme.blockNames.pools{"tournament":"Longsword"}',
    );
    expect(blockName(block({ competitionRound: 2 }), 'Longsword', t)).toBe(
      'common.programme.blockNames.poolsRound{"tournament":"Longsword","round":2}',
    );
    expect(blockName(block({ competitionPhase: 'finals' }), 'Longsword', t)).toBe(
      'common.programme.blockNames.finals{"tournament":"Longsword"}',
    );
  });

  it('a competition block whose Tournament was deleted: its phase alone', () => {
    expect(blockName(block({}), null, t)).toBe('common.programme.blockNames.poolsAlone');
    expect(blockName(block({ competitionPhase: 'bracket' }), null, t)).toBe(
      'common.programme.blockNames.bracketAlone',
    );
  });
});

describe('namesItself', () => {
  // The rule 0323's `event_programme_blocks_named` holds: a block with no typed name.
  it('a competition block, or a bar with a kind; never a bar of the organiser with neither', () => {
    expect(namesItself(block({}))).toBe(true);
    expect(namesItself(block({ blockType: 'break', nameKind: 'lunch' }))).toBe(true);
    expect(namesItself(block({ blockType: 'admin', nameKind: null }))).toBe(false);
    expect(namesItself(block({ blockType: 'workshop', nameKind: undefined }))).toBe(false);
  });
});
