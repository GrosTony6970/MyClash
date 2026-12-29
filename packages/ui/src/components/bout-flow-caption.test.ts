import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { describe, expect, it } from 'vitest';
import type { BoutFlowSeries } from '../utils/bout-flow';
import { describeBoutFlow } from './bout-flow-caption';

const said = (locale: 'en' | 'fr', leadChanges: number, points: number) =>
  describeBoutFlow(
    { leadChanges, longestRun: { side: 'red', points }, maxDoubles: null } as BoutFlowSeries,
    'Ana',
    'Zoe',
    createTranslator(messages[locale]),
  );

describe('the bout in one line', () => {
  it.each([
    ['en', 0, 1, 'no lead change · longest run 1 pt (Ana)'],
    ['en', 1, 2, '1 lead change · longest run 2 pts (Ana)'],
    ['en', 3, 4, '3 lead changes · longest run 4 pts (Ana)'],
    ['fr', 0, 1, 'aucun changement de leader · plus longue série 1 pt (Ana)'],
    ['fr', 1, 2, '1 changement de leader · plus longue série 2 pts (Ana)'],
  ] as const)('%s, %i lead changes, a run of %i', (locale, changes, run, line) => {
    expect(said(locale, changes, run)).toBe(line);
  });
});
