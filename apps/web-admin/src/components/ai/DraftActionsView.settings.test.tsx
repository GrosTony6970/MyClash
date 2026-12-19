import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReadableDraftAction } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';

/**
 * Claude's Tournament settings drafts (slice S5, ruling 1059.4): Marie asked Claude to rename the
 * Longsword Open, raise its cap, make it a team Tournament and drop its bracket. The history says
 * each setting before → after and what follows, in her language, from what the draft stored.
 */
const line = (locale: 'en' | 'fr', action: ReadableDraftAction) =>
  renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DraftActionsView actions={[action]} />
    </I18nProvider>,
  );

const SETTINGS: ReadableDraftAction = {
  kind: 'update_tournament',
  tournament: 'Longsword Open',
  changes: [
    { field: 'name', before: 'Longsword Open', after: 'Longsword Open Feder' },
    { field: 'maxEntrants', before: 48, after: null },
    { field: 'kind', before: 'individual', after: 'team' },
    {
      field: 'format',
      before: {
        name: 'Custom',
        start: 'pools',
        poolRounds: 1,
        ending: 'single_elim',
        poolSize: 6,
        bracketSize: null,
      },
      after: { unknown: true },
    },
    { field: 'color', before: 'teal', after: 'mauve' },
  ],
  clears: ['waitlist'],
  rulesReset: true,
  mayEnd: true,
};

describe("DraftActionsView, Claude's Tournament settings drafts", () => {
  it('says each setting before → after, and what follows, in EN', () => {
    const words = line('en', SETTINGS);
    expect(words).toContain(
      'Change the settings of Longsword Open — name: Longsword Open → Longsword Open Feder',
    );
    expect(words).toContain('most entrants: 48 → —');
    expect(words).toContain('entrants: individual Fighters → teams');
    expect(words).toContain('format: Pools, then single elimination, Pools of 6 → (unknown)');
    expect(words).toContain('this clears the waiting list');
    expect(words).toContain('the match rules go back to the new ruleset&#x27;s');
    expect(words).toContain('if its last part is over, this change ends the Tournament');
  });

  it('says them in FR', () => {
    const words = line('fr', SETTINGS);
    expect(words).toContain('Modifier les réglages de Longsword Open');
    expect(words).toContain('inscrits : combattants individuels → équipes');
    // A colour by its name; one the page has no word for, as stored.
    expect(words).toContain('couleur : Bleu canard → mauve');
    expect(words).toContain('cela efface la liste d&#x27;attente');
    expect(words).toContain('si sa dernière partie est terminée, ce changement termine le tournoi');
  });

  it('says nothing of what follows when nothing does', () => {
    const plain: ReadableDraftAction = {
      ...SETTINGS,
      changes: [],
      clears: [],
      rulesReset: false,
      mayEnd: false,
    } as ReadableDraftAction;
    expect(line('en', plain)).not.toContain('clears');
    expect(line('en', plain)).not.toContain('match rules');
  });
});
