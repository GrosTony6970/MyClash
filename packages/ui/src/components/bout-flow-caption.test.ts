import { createTranslator, messages } from '@myclash/i18n';
import { describe, expect, it } from 'vitest';
import type { BoutFlowSeries } from '../utils/bout-flow';
import { describeBoutFlow } from './bout-flow-caption';

/** `t` has no plurals, so the words hold for one change of the lead as for many: no "1 lead changes". */
const flow = (leadChanges: number): BoutFlowSeries => ({
  points: [],
  xAxis: 'index',
  pauses: [],
  leadChanges,
  longestRun: { side: 'red', points: 3 },
  doubles: 0,
  maxDoubles: null,
  doubleLoss: false,
  pointCap: null,
  reverse: false,
});

describe('the bout in one line', () => {
  it.each([
    ['en', 0, 'Lead changes: 0 · longest run: 3 pts (Léa Fontaine)'],
    ['en', 1, 'Lead changes: 1 · longest run: 3 pts (Léa Fontaine)'],
    // A no-break space before each colon: the line wraps on a phone, and none starts with one.
    ['fr', 1, 'Changements de leader\u00a0: 1 · plus longue série\u00a0: 3 pts (Léa Fontaine)'],
    ['fr', 4, 'Changements de leader\u00a0: 4 · plus longue série\u00a0: 3 pts (Léa Fontaine)'],
  ] as const)('in %s, with %i', (locale, count, words) => {
    const t = createTranslator(messages[locale]);
    expect(describeBoutFlow(flow(count), 'Léa Fontaine', 'Marc Petit', t)).toBe(words);
  });
});
