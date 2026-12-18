/**
 * The format cards (S3): the six common formats, the phases each runs, and what a team may run.
 * The fixture beside this file is read by the database probe (`format-cards-probe.mjs`), so the
 * SQL list of a format's phase types is pinned to this module.
 */
import { describe, expect, it } from 'vitest';
import fixture from './format-cards.fixture.json';
import {
  DEFAULT_FORMAT,
  FORMAT_CARDS,
  TEAM_CARDS,
  cardOf,
  formatUses,
  isFormatCardId,
  phaseTypesOf,
  teamFormatIssue,
  withCard,
  withRounds,
  type FormatCardId,
  type TournamentFormat,
} from './tournament-format';

const card = (id: FormatCardId) => withCard(DEFAULT_FORMAT, id);

describe('phaseTypesOf', () => {
  it.each([
    ['pools-single', ['pool', 'single_elim']],
    ['pools-double', ['pool', 'double_elim']],
    ['pools-only', ['pool']],
    ['swiss-single', ['swiss', 'single_elim']],
    ['bracket-only', ['single_elim']],
    ['two-rounds-single', ['pool', 'single_elim']],
  ] as Array<[FormatCardId, string[]]>)('%s runs %j', (id, types) => {
    expect(phaseTypesOf(card(id))).toEqual(types);
  });

  it('a Custom mix runs every part it names', () => {
    const custom: TournamentFormat = {
      ...DEFAULT_FORMAT,
      start: 'pools-swiss',
      ending: 'double_elim',
    };
    expect(phaseTypesOf(custom)).toEqual(['pool', 'swiss', 'double_elim']);
    expect(phaseTypesOf({ ...DEFAULT_FORMAT, start: 'swiss', ending: 'none' })).toEqual(['swiss']);
  });
});

describe('cardOf', () => {
  it('names each card back, and the default as Pools then single elimination', () => {
    for (const { id } of FORMAT_CARDS) expect(cardOf(card(id))).toBe(id);
    expect(cardOf(DEFAULT_FORMAT)).toBe('pools-single');
  });

  it('a mix no card has is Custom', () => {
    expect(cardOf({ ...DEFAULT_FORMAT, start: 'pools-swiss' })).toBe('custom');
    const three = withCard(DEFAULT_FORMAT, 'two-rounds-single');
    expect(cardOf({ ...three, poolRounds: 3, cuts: [...three.cuts, three.cuts[0]!] })).toBe(
      'custom',
    );
    expect(cardOf({ ...DEFAULT_FORMAT, start: 'none', ending: 'double_elim' })).toBe('custom');
  });

  it('the cuts, the ranking and the sizes are details of any card', () => {
    expect(cardOf({ ...DEFAULT_FORMAT, ranking: 'stage-first', poolSize: 6 })).toBe('pools-single');
  });
});

describe('isFormatCardId', () => {
  it('knows the six cards, and nothing else, Custom included', () => {
    for (const { id } of FORMAT_CARDS) expect(isFormatCardId(id)).toBe(true);
    for (const other of ['custom', 'round-robin', undefined, 3]) {
      expect(isFormatCardId(other)).toBe(false);
    }
  });
});

describe('withCard', () => {
  it('keeps the ranking and the sizes', () => {
    const mine: TournamentFormat = {
      ...DEFAULT_FORMAT,
      ranking: 'stage-first',
      poolSize: 6,
      bracketSize: 16,
    };
    const only = withCard(mine, 'pools-only');
    expect(only).toMatchObject({ start: 'pools', ending: 'none', ranking: 'stage-first' });
    expect(only).toMatchObject({ poolSize: 6, bracketSize: 16 });
  });

  it('withRounds: a third round keeps the cut after round 1 and opens the next to everyone', () => {
    const two: TournamentFormat = {
      ...DEFAULT_FORMAT,
      poolRounds: 2,
      cuts: [{ goOn: 24, by: 'by-pool-place', tiers: null }],
    };
    expect(withRounds(two, 3).cuts).toEqual([
      { goOn: 24, by: 'by-pool-place', tiers: null },
      { goOn: null, by: 'overall', tiers: null },
    ]);
    expect(withRounds(two, 1)).toEqual({ ...two, poolRounds: 1, cuts: [] });
  });

  it('takes the rounds down to one, its cuts with them, and up to two with an open cut', () => {
    const two = card('two-rounds-single');
    expect(two).toMatchObject({
      poolRounds: 2,
      cuts: [{ goOn: null, by: 'overall', tiers: null }],
    });
    expect(withCard(two, 'pools-single')).toMatchObject({ poolRounds: 1, cuts: [] });
  });
});

describe('formatUses', () => {
  it('says which phases a format uses, for every screen that hides', () => {
    expect(formatUses(card('swiss-single'))).toEqual({
      pools: false,
      swiss: true,
      bracket: true,
      doubleElim: false,
    });
    expect(formatUses(card('pools-double'))).toEqual({
      pools: true,
      swiss: false,
      bracket: true,
      doubleElim: true,
    });
    expect(formatUses(card('pools-only')).bracket).toBe(false);
  });
});

describe('teamFormatIssue', () => {
  it('a team runs its four cards, and the default', () => {
    for (const id of TEAM_CARDS) expect(teamFormatIssue(card(id))).toBeNull();
    expect(teamFormatIssue(DEFAULT_FORMAT)).toBeNull();
    expect(TEAM_CARDS).toEqual(['pools-single', 'pools-only', 'bracket-only', 'two-rounds-single']);
  });

  it('a team runs two or three pool rounds (ruling 1427)', () => {
    expect(teamFormatIssue(card('two-rounds-single'))).toBeNull();
    const three = {
      ...card('two-rounds-single'),
      poolRounds: 3 as const,
      cuts: [
        { goOn: 8, by: 'overall' as const, tiers: null },
        { goOn: 4, by: 'overall' as const, tiers: null },
      ],
    };
    expect(teamFormatIssue(three)).toBeNull();
  });

  it('a team runs no Swiss and no double elimination', () => {
    expect(teamFormatIssue(card('pools-double'))).toBe('ending');
    expect(teamFormatIssue(card('swiss-single'))).toBe('start');
    expect(teamFormatIssue({ ...DEFAULT_FORMAT, start: 'pools-swiss' })).toBe('start');
  });
});

describe('the fixture the database probe reads', () => {
  it('holds each card, its format and its phase types, as this module says', () => {
    expect(fixture).toEqual(
      FORMAT_CARDS.map(({ id }) => ({ id, format: card(id), phaseTypes: phaseTypesOf(card(id)) })),
    );
  });
});
