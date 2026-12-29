import { beforeAll, describe, expect, it } from 'vitest';
import {
  RULES_CHANGE_PATHS,
  formatPhaseOfPath,
  rulesChangeKey,
  rulesChangeLines,
  type RulesChange,
  type RulesChangePath,
} from './rules-change';
import { sameTournamentName } from './tournament-name';

type Tree = { readonly [key: string]: string | Tree };

/**
 * The two `common` namespaces, read from the i18n package's source. @myclash/i18n is not a
 * dependency of this package (it would be its only one besides rules), and the i18n sweep checks
 * only `t('…')` calls, not a key held in a map: this is the check that each key resolves. The path
 * is built at run time so tsc does not pull the other package's files into this one's program; it
 * starts from this file's folder because Vite resolves a computed import from the project root.
 * The whole dictionary (`index.ts`), not `common.ts`: `rulesChange` is composed into `common`
 * there, and common.ts leaves it out (`en/rules-change.ts` says why).
 */
// Vitest gives every module its folder; this package compiles without Node's types.
declare const __dirname: string;

async function commonOf(locale: 'en' | 'fr'): Promise<Tree> {
  const source = `${__dirname}/../../i18n/src/messages/${locale}/index.ts`;
  const dictionary = (await import(source)) as Record<typeof locale, { common: Tree }>;
  return dictionary[locale].common;
}

function resolve(tree: Tree, key: string): unknown {
  const [namespace, ...rest] = key.split('.');
  expect(namespace).toBe('common');
  let cursor: unknown = tree;
  for (const segment of rest) cursor = (cursor as Record<string, unknown> | undefined)?.[segment];
  return cursor;
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** A translator over one locale's `common`, interpolating `{name}` as the real one does. */
function translator(tree: Tree): Translate {
  return (key, params = {}) => {
    const template = resolve(tree, key);
    if (typeof template !== 'string') throw new Error(`no words for ${key}`);
    return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]));
  };
}

let en: Translate;
let fr: Translate;
// Vite transforms the whole i18n dictionary here: well under a second alone, past the default
// 10 s under the full chain's load. 60 s, so a loaded machine is not a red.
beforeAll(async () => {
  en = translator(await commonOf('en'));
  fr = translator(await commonOf('fr'));
}, 60_000);

const change = (path: RulesChangePath, before: unknown, after: unknown): RulesChange => ({
  path,
  before,
  after,
});

describe('rulesChangeKey', () => {
  const paths: RulesChangePath[] = [...RULES_CHANGE_PATHS, 'unknown'];

  it('has a key for every path of the list and for unknown', () => {
    expect(Object.keys(rulesChangeKey).sort()).toEqual([...paths].sort());
  });

  it.each(['en', 'fr'] as const)('words every path in %s', async (locale) => {
    const tree = await commonOf(locale);
    const unworded = paths.filter(
      (path) => typeof resolve(tree, rulesChangeKey[path]) !== 'string',
    );
    expect(unworded).toEqual([]);
  });
});

describe('formatPhaseOfPath', () => {
  it.each([
    ['matchFormat.timeLimitsSeconds.pool', 'pool'],
    ['matchFormat.timeLimitsSeconds.swiss', 'swiss'],
    ['matchFormat.timeLimitsSeconds.bracket', 'bracket'],
    ['matchFormat.timeLimitsSeconds.finals', 'finals'],
    ['matchFormat.bestOf.pool', 'pool'],
    ['matchFormat.bestOf.swiss', 'swiss'],
    ['matchFormat.bestOf.bracket', 'bracket'],
    ['matchFormat.bestOf.finals', 'finals'],
    ['matchFormat.levelAtTime.pool', 'pool'],
    ['matchFormat.levelAtTime.swiss', 'swiss'],
    ['matchFormat.levelAtTime.bracket', 'bracket'],
    ['matchFormat.levelAtTime.finals', 'finals'],
    ['matchFormat.venuesPerRound.pool', 'pool'],
    ['matchFormat.venuesPerRound.swiss', 'swiss'],
    ['matchFormat.venuesPerRound.bracket', 'bracket'],
    ['matchFormat.venuesPerRound.finals', 'finals'],
    ['matchFormat.teamDuels.pool', 'pool'],
    ['matchFormat.teamDuels.bracket', 'bracket'],
    ['matchFormat.teamDuels.finals', 'finals'],
  ] as const)('reads %s as the %s phase', (path, phase) => {
    expect(formatPhaseOfPath(path)).toBe(phase);
  });

  it('gives every other path no phase', () => {
    const phased = RULES_CHANGE_PATHS.filter((path) => formatPhaseOfPath(path) !== null);
    expect(phased).toHaveLength(19);
    expect(formatPhaseOfPath('matchFormat.pointCap')).toBeNull();
    expect(formatPhaseOfPath('matchFormat.scoringUnit')).toBeNull();
    expect(formatPhaseOfPath('matchFormat.stopWhenDecided')).toBeNull();
    expect(formatPhaseOfPath('matchFormat.softClockLimitSeconds')).toBeNull();
    expect(formatPhaseOfPath('unknown')).toBeNull();
  });
});

describe('rulesChangeLines', () => {
  it('words a number as before and after', () => {
    const changes = [change('matchFormat.pointCap', 5, 7)];
    expect(rulesChangeLines(changes, en)).toEqual(['Point cap: 5 → 7']);
    expect(rulesChangeLines(changes, fr)).toEqual(['Plafond de points : 5 → 7']);
  });

  it('words seconds with their unit, and a null limit as no limit', () => {
    const changes = [change('matchFormat.timeLimitsSeconds.finals', 90, null)];
    expect(rulesChangeLines(changes, en)).toEqual(['Bout time (finals): 90 s → No limit']);
    expect(rulesChangeLines(changes, fr)).toEqual([
      "Durée d'un assaut (finales) : 90 s → Sans limite",
    ]);
  });

  it('words a null afterblow mode and a null win bonus as the default, another null as none', () => {
    expect(rulesChangeLines([change('winBonus', null, 1)], en)).toEqual(['Win bonus: Default → 1']);
    expect(rulesChangeLines([change('grammar.afterblowFixedValue', null, 1)], en)).toEqual([
      'Fixed afterblow points: None → 1',
    ]);
    expect(rulesChangeLines([change('afterblowMode', null, 'deductive')], en)).toEqual([
      'Afterblow mode: Default → Deductive',
    ]);
  });

  it('words an absent Swiss setting as the pools one', () => {
    const changes = [change('matchFormat.timeLimitsSeconds.swiss', undefined, 60)];
    expect(rulesChangeLines(changes, en)).toEqual([
      'Bout time (Swiss rounds): Same as pools → 60 s',
    ]);
  });

  it('words an enum value and a boolean through their keys', () => {
    const changes = [
      change('matchFormat.maxDoubleHitOutcome', 'double_loss_zero_scores', 'result_stands'),
      change('grammar.hasAfterblow', false, true),
    ];
    expect(rulesChangeLines(changes, fr)).toEqual([
      "Résultat au plafond de doubles : Défaite pour les deux, 0–0 → L'assaut s'arrête, le score reste",
      'Contre-frappe : Non → Oui',
    ]);
  });

  it('words the comparison of Pools per bout, an absent switch as no', () => {
    const on = [change('comparePerBout', undefined, true)];
    const off = [change('comparePerBout', true, undefined)];
    expect(rulesChangeLines(on, en)).toEqual(['Compare pools of different sizes: No → Yes']);
    expect(rulesChangeLines(off, en)).toEqual(['Compare pools of different sizes: Yes → No']);
    expect(rulesChangeLines(on, fr)).toEqual([
      'Comparer des poules de tailles différentes : Non → Oui',
    ]);
  });

  it('words the venues settings', () => {
    const changes = [
      change('matchFormat.scoringUnit', 'points', 'venues'),
      change('matchFormat.venuesPerRound.finals', 5, 7),
      change('matchFormat.stopWhenDecided', true, false),
    ];
    expect(rulesChangeLines(changes, en)).toEqual([
      'Scoring unit: Points → Won venues',
      'Venues per round (finals): 5 → 7',
      'Stop a round once decided: Yes → No',
    ]);
  });

  describe('the swap rule (slice 3 plan, call 7): an absent rule is none, never changed', () => {
    const added = [
      change('matchFormat.teamSwap.count', undefined, 'seconds'),
      change('matchFormat.teamSwap.every', undefined, 30),
      change('matchFormat.teamSwap.who', undefined, 'together'),
    ];
    const removed = [
      change('matchFormat.teamSwap.count', 'exchanges', undefined),
      change('matchFormat.teamSwap.every', 3, undefined),
      change('matchFormat.teamSwap.who', 'alternating', undefined),
    ];

    it('words a rule added', () => {
      expect(rulesChangeLines(added, en)).toEqual([
        'Swap rule, counted in: None → Seconds',
        'Swap rule, every: None → 30',
        'Swap rule, who swaps: None → Together',
      ]);
      expect(rulesChangeLines(added, fr)).toEqual([
        'Règle de changement, comptée en : Aucun → Secondes',
        'Règle de changement, intervalle : Aucun → 30',
        'Règle de changement, qui change : Aucun → Ensemble',
      ]);
    });

    it('words a rule removed', () => {
      expect(rulesChangeLines(removed, en)).toEqual([
        'Swap rule, counted in: Exchanges → None',
        'Swap rule, every: 3 → None',
        'Swap rule, who swaps: One team at a time → None',
      ]);
      expect(rulesChangeLines(removed, fr)).toEqual([
        'Règle de changement, comptée en : Échanges → Aucun',
        'Règle de changement, intervalle : 3 → Aucun',
        'Règle de changement, qui change : Une équipe à la fois → Aucun',
      ]);
    });

    it('words survivor, "each team on its own" (slice 3b, S4)', () => {
      const own = [change('matchFormat.teamSwap.who', 'together', 'own')];
      expect(rulesChangeLines(own, en)).toEqual([
        'Swap rule, who swaps: Together → Each team on its own',
      ]);
      expect(rulesChangeLines(own, fr)).toEqual([
        'Règle de changement, qui change : Ensemble → Chaque équipe pour soi',
      ]);
    });

    it('words a rule edited, `every` as a bare number', () => {
      const edited = [
        change('matchFormat.teamSwap.count', 'exchanges', 'points'),
        change('matchFormat.teamSwap.every', 3, 5),
      ];
      expect(rulesChangeLines(edited, en)).toEqual([
        'Swap rule, counted in: Exchanges → Points',
        'Swap rule, every: 3 → 5',
      ]);
    });
  });

  it('words a duels phase as changed: its value is an object (call 22)', () => {
    const duels = { count: 4, fightAll: true };
    const changes = [
      change('matchFormat.teamDuels.pool', undefined, duels),
      change('matchFormat.teamDuels.bracket', { ...duels, count: 3 }, duels),
      change('matchFormat.teamDuels.finals', duels, undefined),
    ];
    expect(rulesChangeLines(changes, en)).toEqual([
      'Duels (pools) changed',
      'Duels (bracket) changed',
      'Duels (finals) changed',
    ]);
    expect(rulesChangeLines(changes, fr)).toEqual([
      'Modification : Duels (poules)',
      'Modification : Duels (tableau)',
      'Modification : Duels (finales)',
    ]);
  });

  it('never shows a raw code: a value it cannot word reads as changed', () => {
    const changes = [
      change('matchFormat.timerMode', 'countdown', 'hourglass'),
      change('matchFormat.pointCap', 5, '7'),
      change('winBonus', undefined, 1),
    ];
    expect(rulesChangeLines(changes, en)).toEqual([
      'Timer mode changed',
      'Point cap changed',
      'Win bonus changed',
    ]);
  });

  it('words a list path as changed, never its value', () => {
    const targets = [{ name: 'head', value: 3 }];
    const changes = [change('grammar.targets', targets, [])];
    expect(rulesChangeLines(changes, en)).toEqual(['Targets changed']);
    expect(rulesChangeLines(changes, fr)).toEqual(['Modification : Cibles']);
  });

  it('words a club\'s own formula as one line on the public notice (ruling "Private formula")', () => {
    const changes = [
      change('scoreFormula', { a: 1 }, { a: 2 }),
      change('constants', { k: 1 }, { k: 2 }),
      change('tiebreakers', [], []),
      change('doublePenaltyFormula', null, { b: 1 }),
      change('winBonus', 1, 2),
    ];
    expect(rulesChangeLines(changes, en, { privateFormula: true })).toEqual([
      'The scoring formula changed',
      'Win bonus: 1 → 2',
    ]);
    expect(rulesChangeLines(changes, fr, { privateFormula: true })[0]).toBe(
      'La formule de score a changé',
    );
    // Without it (the admin dialog, a built-in on both sides) each part keeps its own line.
    expect(rulesChangeLines(changes, en)).toHaveLength(5);
  });

  it('words a version move of the engine as how a bout ends', () => {
    const changes = [change('engine', 'TF_v1@1.0.0', 'TF_v1@1.1.0')];
    expect(rulesChangeLines(changes, en)).toEqual(['How a bout ends changed']);
    expect(rulesChangeLines(changes, fr)).toEqual(['Modification : Règles de fin de combat']);
  });

  it('reads a path this build does not know as another setting, once', () => {
    const changes = [
      change('unknown', {}, {}),
      { path: 'matchFormat.newSetting' as string as RulesChangePath, before: 1, after: 2 },
    ];
    expect(rulesChangeLines(changes, en)).toEqual(['Another scoring setting changed']);
  });
});

describe('rulesChangeLines over the forfeit rules (rulings 142, 145, 147)', () => {
  it('words "disqualify after" off and a count, in both languages', () => {
    const changes = [change('forfeitRules.disqualifyAfter', 'off', 2)];
    expect(rulesChangeLines(changes, en)).toEqual(['Disqualify after this many forfeits: Off → 2']);
    expect(rulesChangeLines(changes, fr)).toEqual([
      'Disqualifier après ce nombre de forfaits : Désactivé → 2',
    ]);
  });

  it('words each forfeit enum, a yes or no and a score', () => {
    const changes = [
      change('forfeitRules.reasons.injury.fighter', 'asks', 'withdrawn'),
      change('forfeitRules.reasons.voluntary.outcome', 'fixed_loss', 'draw'),
      change('forfeitRules.secondBlackCard', 'tournament', 'none'),
      change('forfeitRules.disqualifyBeforeFirstBout', false, true),
      change('forfeitRules.reasons.conduct_violation.opponentScore', 6, 9),
    ];
    expect(rulesChangeLines(changes, en)).toEqual([
      'Injury forfeit, the fighter: The official is asked → Is withdrawn',
      'Voluntary withdrawal, the bout counts as: A loss → A draw, 0-0 (a loss in a bracket)',
      'Second black card forfeit: End of tournament → No forfeit',
      'A forfeit before the first bout disqualifies: No → Yes',
      'Conduct violation, opponent’s score on a loss: 6 → 9',
    ]);
    expect(rulesChangeLines(changes.slice(0, 1), fr)).toEqual([
      'Forfait sur blessure, le combattant : L’arbitre est consulté → Est retiré',
    ]);
  });

  it('words a change of what is stored alone, the value in force the same (ruling 147)', () => {
    const set = {
      ...change('forfeitRules.reasons.voluntary.fighter', 'asks', 'asks'),
      stored: 'set' as const,
    };
    const reset = { ...change('forfeitRules.disqualifyAfter', 2, 2), stored: 'reset' as const };
    expect(rulesChangeLines([set, reset], en)).toEqual([
      'Voluntary withdrawal, the fighter: now holds the ruleset’s value',
      'Disqualify after this many forfeits: now follows the ruleset',
    ]);
    expect(rulesChangeLines([set, reset], fr)).toEqual([
      'Abandon volontaire, le combattant : garde désormais la valeur du règlement',
      'Disqualifier après ce nombre de forfaits : suit désormais le règlement',
    ]);
  });

  it('words a stored mark on two different values as the change it is', () => {
    const moved = { ...change('forfeitRules.disqualifyAfter', 2, 3), stored: 'set' as const };
    expect(rulesChangeLines([moved], en)).toEqual(['Disqualify after this many forfeits: 2 → 3']);
  });

  it('words another forfeit rule as changed, never its value', () => {
    const changes = [change('forfeitRules.unknown', { x: 1 }, { x: 2 })];
    expect(rulesChangeLines(changes, en)).toEqual(['Another forfeit rule changed']);
    expect(rulesChangeLines(changes, fr)).toEqual(['Modification : Une autre règle de forfait']);
  });
});

describe('sameTournamentName', () => {
  it('ignores case and runs of whitespace', () => {
    expect(sameTournamentName('Épée  Dames', 'épée dames')).toBe(true);
    expect(sameTournamentName('  Épée Dames\t', 'Épée Dames')).toBe(true);
    expect(sameTournamentName('Épée\t\tDames', 'ÉPÉE DAMES')).toBe(true);
  });

  it('keeps accents', () => {
    expect(sameTournamentName('Épée Dames', 'Epee dames')).toBe(false);
  });

  it('reads an accent typed as a combining mark as the same accent', () => {
    expect(sameTournamentName('Épée Dames', 'Épée Dames')).toBe(true);
  });

  it('tells two names apart', () => {
    expect(sameTournamentName('Épée Dames', 'Épée Hommes')).toBe(false);
    expect(sameTournamentName('Épée Dames', '')).toBe(false);
  });
});
