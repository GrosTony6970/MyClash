import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReadableDraftAction } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';

/**
 * A bracket the assistant drafts says which Pools seed it (ruling 993). A Tournament of two or
 * three pool rounds (S2 part 2) has one Pool phase per round: the line names a later round, and
 * reads as before for round 1, which every other Tournament has.
 */
const bracketFrom = (round: number): ReadableDraftAction[] => [
  {
    kind: 'generate_bracket',
    tournament: { name: 'Longsword Open' },
    poolPhase: { type: 'pool', tournament: 'Longsword Open', round },
  },
];

const line = (locale: 'en' | 'fr', round: number) =>
  renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DraftActionsView actions={bracketFrom(round)} />
    </I18nProvider>,
  );

describe('DraftActionsView, the pool round a bracket is seeded from', () => {
  it('names a later round, in EN and FR', () => {
    expect(line('en', 2)).toContain('seeded from the Pools of Longsword Open, round 2');
    expect(line('fr', 2)).toContain('classement issu de la phase poules de Longsword Open, tour 2');
  });

  it('says nothing of round 1', () => {
    expect(line('en', 1)).toContain('seeded from the Pools of Longsword Open</li>');
  });
});
