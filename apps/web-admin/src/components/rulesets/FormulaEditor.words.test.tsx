import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { FormulaEditor } from './FormulaEditor';
import { RulesetMatchFormatBox } from './RulesetMatchFormatBox';

/**
 * The formula editor's parse errors ("Empty formula", "Mismatched parentheses") and the
 * ruleset form's timer and scoring options ("Countdown", "Reverse (zero loses)") were English
 * written outside JSX, where the lint does not look: a French organiser read them in English.
 */
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('the words of the ruleset editor', () => {
  it('says why a formula does not parse in the reader’s language', () => {
    act(() =>
      root.render(
        <I18nProvider locale="fr">
          <FormulaEditor value={null} onChange={() => undefined} />
        </I18nProvider>,
      ),
    );
    expect(container.textContent).toContain('Formule vide');
    expect(container.textContent).not.toContain('Empty formula');
  });

  it('names the timer and scoring options through the translator', () => {
    act(() =>
      root.render(
        <I18nProvider locale="fr">
          <RulesetMatchFormatBox
            own={{}}
            loaded={{}}
            onChange={() => undefined}
            onValidity={() => undefined}
            hasMaxDoubles
            hasVenues
          />
        </I18nProvider>,
      ),
    );
    const options = [...container.querySelectorAll('option')].map((o) => o.textContent);
    const bestOf = ['Manche unique', 'Au meilleur des 3', 'Au meilleur des 5', 'Au meilleur des 7'];
    expect(options).toEqual([
      'Points (valeur des cibles)',
      'Venues (1 par venue gagnée)',
      'Compte à rebours',
      'Chronomètre croissant',
      'Normal',
      'Inversé (zéro perd)',
      ...bestOf,
      ...bestOf,
      ...bestOf,
      // The swap rule's "who swaps" (slice 3a; survivor, 3b): no rule is stored, so no count is
      // offered yet.
      'Pas de règle de changement',
      'Les deux équipes ensemble',
      'Une équipe à la fois',
      'Chaque équipe pour soi',
    ]);
    const labels = [...container.querySelectorAll('label')].map((l) => l.textContent);
    expect(labels).toEqual(
      expect.arrayContaining(['Manches poules', 'Manches brackets', 'Manches finales']),
    );
    expect(container.textContent).not.toContain('Best of');
  });

  it('names the venues stop and the engine value its badge and Reset put back', () => {
    act(() =>
      root.render(
        <I18nProvider locale="fr">
          <RulesetMatchFormatBox
            own={{ scoringUnit: 'venues', stopWhenDecided: false }}
            loaded={{}}
            onChange={() => undefined}
            onValidity={() => undefined}
            hasMaxDoubles
            hasVenues
          />
        </I18nProvider>,
      ),
    );
    const labels = [...container.querySelectorAll('label')].map((l) => l.textContent);
    expect(labels).toContain("Arrêter la manche dès qu'elle est décidée");
    // The engine stops a decided round: its badge and its Reset say "Oui", not nothing.
    const titles = [...container.querySelectorAll('[title]')].map((e) => e.getAttribute('title'));
    expect(titles).toEqual(expect.arrayContaining(['Par défaut : Oui', 'Revenir à Oui']));
  });
});
