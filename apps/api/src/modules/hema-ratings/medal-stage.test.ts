import { describe, expect, it } from 'vitest';
import { classifyStage, proposeMedal, type StageKind } from './medal-stage';

/** Every stage text read on a real page. A new one is one new entry. */
const KNOWN: Array<[StageKind, string[]]> = [
  ['final', ['Gold Medal Match', 'Final', 'Gold Match', 'Gold match', 'Gold Final', 'Gold']],
  ['bronze', ['Bronze Medal Match', 'Bronze final', 'bronze Final', 'Third place']],
  [
    'semi',
    [
      ...['Semifinals', 'Semifinal', 'semi Final', 'Semi Final', 'Semi-final', '1/2', 'Final 1/2'],
      ...['Semifinal 1', 'Semifinal 2'],
    ],
  ],
  [
    'earlier',
    [
      ...['1/4', 'Final 1/4', 'Final 1/8', '1/8', '1/16', '1/8 FINAL', '1/8 Final', '1/4 FINAL'],
      ...['1/16 FINAL', '1/16 Final', '1/32 FINAL', '1/16th Finals', '1/8th Finals'],
      ...['Quarterfinal', 'Quarterfinals', 'quarter Final', 'Quarter Finals', 'Quarterfinal 4'],
      ...['Eighth-Finals', 'Eighth-finals', 'Eighthfinal', 'Eighthfinal 1', 'Eighthfinal 7'],
      ...['Sixteenthfinal 1', 'Sixteenthfinal 13', 'Sixteenth Final', '16th-finals', 'Final 16th'],
      ...['8th', '16th', 'Top 8', 'Top 16', 'Top 32', 'Top 64', 'Best 16', 'Best 32', 'Best 64'],
      ...['Round of 64'],
    ],
  ],
  [
    'pool',
    [
      ...['Pools', 'Pool', 'Pool 1', 'POOL 8', '1 Pool', 'Pool 01', 'Pool Set 1', 'pool 7'],
      ...['Pool D', 'Pool4', 'pool 28', 'Elimination Pool', 'Elimination pools', 'Final Pool'],
      ...['Final pool', 'Finals pool', 'First phase pools', 'Second phase pools', 'Playoff pools'],
      ...['Big pools', 'Phase2.Pool1', 'Group 7'],
    ],
  ],
  ['consolation', ['Consolation Semifinals', 'Consolation Bracket']],
  ['bracket', ['Elimination Bracket', 'Elimination', 'Elimination round 1', 'elimination round 5']],
];

/** Texts the table does not hold: the best guess at their kind, never known. */
const LOOSE: Array<[string, StageKind]> = [
  ['Losers Bracket Final', 'consolation'],
  ['Placement final', 'consolation'],
  ['Finale de repêchage', 'consolation'],
  ['Petite finale', 'bronze'],
  ['Small Final', 'bronze'],
  ['3rd place final', 'bronze'],
  ['3rd', 'bronze'],
  ['3e place', 'bronze'],
  ['3ème place', 'bronze'],
  ['Troisième place', 'bronze'],
  ['Match pour la 3e place', 'bronze'],
  ['Finale 3e place', 'bronze'],
  ['Third-place match', 'bronze'],
  ['3rd/4th place', 'bronze'],
  ['3rd-4th place', 'bronze'],
  ['3rd and 4th place', 'bronze'],
  ['Match for 3rd', 'bronze'],
  ['3rd final', 'bronze'],
  ['Elimination, 3rd place', 'bronze'],
  // "Third" counts the bouts of another round here.
  ['3rd quarterfinal', 'earlier'],
  ['3rd Quarter-Final', 'earlier'],
  ['Third Quarter Final', 'earlier'],
  ['3rd Semi Final', 'semi'],
  ['Third elimination round', 'bracket'],
  ['3rd-elimination', 'bracket'],
  ['Bronze Pool', 'pool'],
  // A fraction before the pool names the round the pool belongs to.
  ['1/2 Final Pool 2', 'semi'],
  ['1/2 Pool 1', 'semi'],
  ['1/4 Final Pool 1', 'earlier'],
  ['1/8 Pool 3', 'earlier'],
  ['Elimination pool 1/2', 'pool'],
  ['Poule demi-finale', 'semi'],
  ['Semifinal Pool 1', 'semi'],
  ['Quarterfinal 1/2', 'earlier'],
  ['Final <1/4>', 'earlier'],
  ['Final 1/2 B', 'semi'],
  ['Demi-finale', 'semi'],
  ['Semifinal A', 'semi'],
  ['1/64 Final', 'earlier'],
  ['Finale 1/4', 'earlier'],
  ['Quarter-Final 3', 'earlier'],
  ['Quart de finale', 'earlier'],
  ['Huitième de finale', 'earlier'],
  ['Seizièmes de finale', 'earlier'],
  ['Eighth of final', 'earlier'],
  ['Third phase pools', 'pool'],
  ['Halbfinale Pool 1', 'pool'],
  ['Pool final', 'pool'],
  ['Finals Group A', 'pool'],
  ['Grand Final', 'final'],
  ['Finals', 'final'],
  ['Finale', 'final'],
  ['Gold Medal Bout', 'final'],
];

/** They hold "final", "gold" or a number, and nothing says they decide the gold medal. */
const UNKNOWN = [
  ...['', '   ', '1', '67', '452', 'Round 1', 'Round 2', 'Swiss competition 1', 'Free fights'],
  ...[
    '32nd finals',
    '32nd-finals',
    'Pre-final',
    'Pre Final',
    'Top 8 finals',
    'Final 16',
    'Final 8',
  ],
  ...[
    'Final 2',
    'Gold 2',
    'Gold Medal Match 2',
    'Final 5-6',
    'Final 3/4',
    '5th place final',
    '13th place',
    'Third round',
    '3rd-round',
    'Third-round',
    '1/4e finale Poule 1',
    '1/8e Poule 2',
    '1 / 2 Final Pool 1',
    '1/2Pool 1',
    '3rd stage',
    '3e tour',
  ],
  ...['Halbfinale', 'Viertelfinale', 'Achtelfinale', 'Cuartos de final', 'Ottavi di finale'],
  ...[
    'Winners Bracket Final',
    'Final B',
    'Gold League',
    'Finalist round',
    'Medal match',
    '1/3',
    '½ Final',
  ],
];

/** One pool word and exactly one number or letter: a pool for certain. */
const PLAIN_POOLS = [
  ...['Poule 3', 'Poule A', 'Groupe B', 'Pool4', 'Pool Set 2', 'Pool No 3', 'Poule4'],
  ...['Gruppe 1', 'Girone A', 'Grupo 2', 'Grupa C', 'Group set 1'],
];

/** A pool word and more than one number or letter: the rest may name a round of the bracket. */
const DOUBTFUL_POOLS = [
  ...['Poule 8e', 'Poule 16e', 'Groupe 1/8e', 'Pool R16', 'Pool T8', 'Pool L16', 'Pool S/F'],
  ...['Pool Q/F', 'Pool Q.F.', 'Pool K.O.', 'Pool D.E.', 'Pool 1/4 F', 'Pool 1/4 A'],
  ...['Pool - 1/4', 'Poule - 1/8', 'Pool 1/2', 'Group 1/2', 'Pool 1/4', 'Pool 2 - A', 'Pool - 3'],
  ...['Pool 1 2', 'Pool SF', 'Pool n° 4', 'Pool no. 4', 'Pool set', 'Poule phase 2', 'Poules'],
];

describe('classifyStage', () => {
  it.each(PLAIN_POOLS)('knows %s: a plain pool', (text) => {
    expect(classifyStage(text)).toEqual({ kind: 'pool', known: true });
  });

  it.each(DOUBTFUL_POOLS)('reads %s as a pool, not for certain', (text) => {
    expect(classifyStage(text)).toEqual({ kind: 'pool', known: false });
  });

  it.each(KNOWN.flatMap(([kind, texts]) => texts.map((text) => [text, kind] as const)))(
    'knows %s: %s',
    (text, kind) => {
      expect(classifyStage(text)).toEqual({ kind, known: true });
    },
  );

  it.each(LOOSE)('guesses %s: %s', (text, kind) => {
    expect(classifyStage(text)).toEqual({ kind, known: false });
  });

  it.each(UNKNOWN)('cannot tell "%s"', (text) => {
    expect(classifyStage(text)).toEqual({ kind: 'unknown', known: false });
  });

  it('folds the case and the spaces', () => {
    expect(classifyStage(' GOLD \n medal   match ')).toEqual({ kind: 'final', known: true });
  });

  it('reads a stage text as long as a page at once', () => {
    const long = 1_000_000;
    const texts = ['9'.repeat(long) + 'x', 'a1 '.repeat(long / 3), ' '.repeat(long) + 'final'];
    const start = performance.now();
    for (const text of texts) classifyStage(text);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

/** A pool word and more: the round of the bracket may be in the rest. */
const NOT_PLAIN_POOLS = [
  ...DOUBTFUL_POOLS,
  ...['1/4e finale Poule 1', '1/8e Poule 2', '1 / 2 Final Pool 1', '1/2Pool 1', '8e Poule 2'],
  ...['Halbfinale Pool 1', 'Pool final', 'Finals Group A', 'Gruppe Halbfinale', 'Pool финал'],
];

type Fight = Parameters<typeof proposeMedal>[0]['fights'][number];
const won = (stage: string): Fight => ({ stage, outcome: 'WIN' });
const lost = (stage: string): Fight => ({ stage, outcome: 'LOSS' });
const drew = (stage: string): Fight => ({ stage, outcome: 'DRAW' });

describe('proposeMedal', () => {
  it.each<[string, Fight[], 1 | 2 | 3, boolean, Fight]>([
    ['a final won', [won('Final'), won('Semifinal')], 1, true, won('Final')],
    ['a final lost', [lost('Gold Medal Match')], 2, true, lost('Gold Medal Match')],
    ['a final won, by a text not known', [won('Grand Final')], 1, false, won('Grand Final')],
    ['a final lost, by a text not known', [lost('Finals')], 2, false, lost('Finals')],
    ['a bronze match won', [lost('Semifinal 1'), won('Third place')], 3, true, won('Third place')],
    ['a bronze match won, by a text not known', [won('3rd')], 3, false, won('3rd')],
    [
      'a bronze match after a semi-final won',
      [won('1/2'), won('Bronze final')],
      3,
      false,
      won('Bronze final'),
    ],
    ['a semi-final lost, no bronze match', [lost('1/2'), won('1/4')], 3, false, lost('1/2')],
    // Met on a real page: that "Final" is probably the match for the third place.
    [
      'a final won after a lost semi-final',
      [lost('Semifinal'), won('Final')],
      3,
      false,
      won('Final'),
    ],
    [
      'a final won after a lost "1/2 Final Pool 2"',
      [lost('1/2 Final Pool 2'), won('Final')],
      3,
      false,
      won('Final'),
    ],
    [
      'a final won after a lost "1/2 Pool 1"',
      [lost('1/2 Pool 1'), won('Final')],
      3,
      false,
      won('Final'),
    ],
    [
      'a bronze match won and a final won, after a lost semi-final',
      [lost('Semifinal'), won('Final'), won('Third place')],
      3,
      false,
      won('Third place'),
    ],
    [
      'a bronze match won and a final lost, after a lost semi-final',
      [lost('Semifinal'), lost('Final'), won('Third place')],
      3,
      false,
      won('Third place'),
    ],
    // Two brackets in one Division, or one round fought twice: the bouts do not add up.
    ['a final after a lost quarter-final', [lost('1/4'), won('Final')], 1, false, won('Final')],
    [
      'a final after a lost "Elimination round 3"',
      [lost('Elimination round 3'), lost('Final')],
      2,
      false,
      lost('Final'),
    ],
    [
      'a final after one semi-final lost and one won',
      [lost('Semifinal 2'), won('Semifinal 2'), lost('Final')],
      2,
      false,
      lost('Final'),
    ],
    [
      'a final beside a bronze match',
      [won('Bronze Medal Match'), lost('Final')],
      2,
      false,
      lost('Final'),
    ],
    ['a final beside a lost pool bout', [lost('Pool 3'), won('Final')], 1, true, won('Final')],
    [
      'a bronze match beside a lost pool bout',
      [lost('Pool 3'), lost('1/2'), won('1/4'), won('Third place')],
      3,
      true,
      won('Third place'),
    ],
  ])('%s', (_story, fights, rank, sure, fight) => {
    expect(proposeMedal({ fights })).toEqual({ rank, sure, fight });
  });

  it.each([...PLAIN_POOLS, 'Final Pool'])('stays sure beside a lost "%s"', (stage) => {
    for (const [rank, fight] of [
      [1, won('Final')],
      [2, lost('Final')],
      [3, won('Third place')],
    ] as const) {
      expect(proposeMedal({ fights: [lost(stage), fight] })).toEqual({ rank, sure: true, fight });
    }
  });

  it.each(NOT_PLAIN_POOLS)('is not sure of any medal beside "%s", won or lost', (stage) => {
    for (const [rank, fight] of [
      [1, won('Final')],
      [2, lost('Final')],
      [3, won('Third place')],
    ] as const) {
      for (const beside of [won(stage), lost(stage)]) {
        expect(proposeMedal({ fights: [beside, fight] })).toEqual({ rank, sure: false, fight });
      }
    }
  });

  // The medal's own bout is a known text in each: only the bout beside it raises the doubt.
  it.each<[1 | 2 | 3, Fight, Fight]>([
    [1, won('Final'), lost('Halbfinale')],
    [1, won('Final'), lost('Cuartos de final')],
    [1, won('Final'), lost('32nd finals')],
    [1, won('Final'), lost('Final 2')],
    [2, lost('Final'), won('Final 2')],
    [1, won('Final'), won('Consolation Semifinals')],
    [1, won('Final'), lost('Consolation Bracket')],
    [2, lost('Final'), won('')],
    [3, won('Third place'), lost('Quarterfinal')],
    [3, won('Third place'), lost('1/8')],
    [3, won('Third place'), lost('Elimination')],
    [3, won('Third place'), won('Halbfinale')],
    [3, won('Third place'), won('Consolation Bracket')],
    [1, won('Final'), lost('1/4 Final Pool 1')],
    [1, won('Final'), lost('1/8 Pool 3')],
    [3, won('Third place'), won('1/2 Pool 1')],
  ])('is not sure of rank %i from %o beside %o', (rank, fight, beside) => {
    expect(proposeMedal({ fights: [beside, fight] })).toEqual({ rank, sure: false, fight });
  });

  it.each<[string, Fight[]]>([
    ['no bout', []],
    ['a lost quarter-final written "Final 1/4"', [lost('Final 1/4')]],
    ['a bronze match lost: fourth place', [lost('Semifinal'), lost('Bronze Medal Match')]],
    ['"3rd/4th place" lost: fourth place', [lost('Semifinal'), lost('3rd/4th place')]],
    ['"3rd-4th place" lost', [lost('Semifinal'), lost('3rd-4th place')]],
    ['"Match for 3rd" lost', [lost('Semifinal'), lost('Match for 3rd')]],
    ['"3rd final" lost', [lost('Semifinal'), lost('3rd final')]],
    ['two bronze matches', [won('Bronze final'), won('Bronze final')]],
    ['a drawn final', [drew('Final')]],
    ['a drawn bronze match', [lost('Semifinal'), drew('Bronze final')]],
    ['two finals: a final fought as a pool', [won('Final'), won('Final')]],
    ['two finals, one by a text not known', [won('Final'), lost('Grand Final')]],
    ['a final lost after a lost semi-final', [lost('Semifinal'), lost('Final')]],
    ['a final drawn after a lost semi-final', [lost('Semifinal'), drew('Final')]],
    ['two finals after a lost semi-final', [lost('Semifinal'), won('Final'), won('Final')]],
    [
      'a bronze match lost and a final won, after a lost semi-final',
      [lost('Semifinal'), lost('Third place'), won('Final')],
    ],
    [
      'two bronze matches and a final, after a lost semi-final',
      [lost('Semifinal'), won('Third place'), won('Third place'), won('Final')],
    ],
    ['a semi-final won and no final', [won('Semifinals')]],
    ['two semi-finals, one won', [won('Semifinal 1'), lost('Semifinal 2')]],
    ['a drawn semi-final', [drew('Semifinal')]],
    [
      'no round that gives a medal',
      [won('Elimination Bracket'), won('67'), won('Final Pool'), won('Top 8'), won('Losers Final')],
    ],
  ])('proposes nothing for %s', (_story, fights) => {
    expect(proposeMedal({ fights })).toBeNull();
  });
});
