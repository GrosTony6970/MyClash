import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TournamentWarning } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { SuggestNotes } from './SuggestNotes';

/**
 * S4, ruling 74: Marie presses Suggest. Her Sabre Open has one Fighter and no cap, and her Rapier
 * Cup's stored format is damaged. Neither got a block; the planner says why, a line each, with the
 * Tournament's name, in her language.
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

const WARNINGS: TournamentWarning[] = [
  { code: 'too_few_entrants', tournamentId: 't-1', tournamentName: 'Sabre Open' },
  { code: 'format_damaged', tournamentId: 't-2', tournamentName: 'Rapier Cup' },
];

async function draw(warnings: TournamentWarning[], locale: 'en' | 'fr' = 'en') {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <SuggestNotes warnings={warnings} />
      </I18nProvider>,
    );
  });
}
const lines = () => [...container.querySelectorAll('li')].map((li) => li.textContent);

describe('what Suggest could not estimate', () => {
  it('says each note with its Tournament, in English', async () => {
    await draw(WARNINGS);
    expect(lines()).toEqual([
      'Sabre Open: fewer than two registered and no cap, so no time was reserved for it.',
      'Rapier Cup: its format cannot be read, so its time was not estimated. Repair it on its Format tab.',
    ]);
  });

  it('and in French', async () => {
    await draw(WARNINGS, 'fr');
    expect(lines()).toEqual([
      "Sabre Open : moins de deux inscrits et pas de limite, donc aucun temps n'est réservé pour ce tournoi.",
      "Rapier Cup : son format est illisible, donc son temps n'est pas estimé. Réparez-le dans son onglet Format.",
    ]);
  });

  it('says nothing when there is nothing to say', async () => {
    await draw([]);
    expect(container.textContent).toBe('');
  });
});
