import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReadableDraftAction } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';

/**
 * Claude's new Tournament with every setting (slice S5, ruling 1059.1): Marie asked for "a
 * Longsword Open of teams of 3, two pool rounds of Pools of 6, a bracket of 16, 48 places". The
 * draft she confirms says each setting, in her language; one it does not set is not said.
 */
const LONGSWORD: Extract<ReadableDraftAction, { kind: 'create_tournament' }> = {
  kind: 'create_tournament',
  name: 'Longsword Open',
  rulesetCode: 'TF_v1',
  rulesetVersion: '1.0.0',
  entrantKind: 'team',
  teamSize: 3,
  blindLineUp: true,
  wholeFormat: {
    name: 'Two pool rounds, then single elimination',
    start: 'pools',
    poolRounds: 2,
    ending: 'single_elim',
    poolSize: 6,
    bracketSize: 16,
  },
  maxEntrants: 48,
  maxWaitlist: 10,
  color: 'amber',
};

const line = (locale: 'en' | 'fr', action: ReadableDraftAction) =>
  renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DraftActionsView actions={[action]} />
    </I18nProvider>,
  );

describe("DraftActionsView, Claude's new Tournament with its settings", () => {
  it('says every setting, in EN', () => {
    expect(line('en', LONGSWORD)).toContain(
      'Create the Tournament Longsword Open — ruleset TF_v1, version 1.0.0, teams of 3, ' +
        'line-ups entered blind, format: Two pool rounds, then single elimination, Pools of 6, ' +
        'bracket of 16, at most 48 entrants, a waiting list of 10, colour Amber',
    );
  });

  it('says every setting, in FR', () => {
    expect(line('fr', LONGSWORD)).toContain(
      'équipes de 3, compositions saisies à l&#x27;aveugle, format : Deux tours de poules',
    );
    expect(line('fr', LONGSWORD)).toContain('poules de 6, tableau de 16, 48 inscrits au plus');
    expect(line('fr', LONGSWORD)).toContain('couleur Ambre');
  });

  it('names a format no card has by its parts', () => {
    const custom: ReadableDraftAction = {
      kind: 'create_tournament',
      name: 'Longsword Open',
      wholeFormat: { ...LONGSWORD.wholeFormat!, name: 'Custom', poolRounds: 3, poolSize: null },
    };
    expect(line('en', custom)).toContain('format: 3 pool rounds, then single elimination');
    expect(line('en', custom)).not.toContain('Pools of');
  });

  it('says none of them when the draft sets none', () => {
    const bare: ReadableDraftAction = { kind: 'create_tournament', name: 'Sabre Open' };
    expect(line('en', bare)).not.toContain('—');
  });
});
