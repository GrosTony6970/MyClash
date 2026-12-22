// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import { FighterStatsPanel, type FighterStatsPanelData } from './FighterStatsPanel';

/**
 * A Fighter's Rapier tab. HEMA Ratings calls the weapon "Single Rapier", so the tab compared two
 * different names and showed no rating. The API now says which weapon each rating is for.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

const single = { weapon: 'Single Rapier', rank: 5, weightedRating: 1500 };
const dagger = { weapon: 'Rapier and Dagger', rank: 9, weightedRating: 1400 };
const fighter: FighterStatsPanelData['fighter'] = {
  weapons: ['Rapier', 'Rapier & Dagger', 'Sabre'].map((name) => ({ weapon_catalog: { name } })),
  hemaRatingsId: '990001',
  hemaRatings: {
    ratings: [dagger, single],
    byWeapon: [
      { weapon: 'Rapier & Dagger', rating: dagger },
      { weapon: 'Rapier', rating: single },
    ],
  },
  medals: [],
};

function openTab(name: string): string {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <I18nProvider locale="en">
        <FighterStatsPanel fighter={fighter} career={null} refereeStats={null} />
      </I18nProvider>,
    ),
  );
  const tab = [...host.querySelectorAll('button')].find((b) => b.textContent === name)!;
  act(() => tab.click());
  return host.textContent ?? '';
}

describe('the HEMA rank under a weapon tab', () => {
  it('shows the Single Rapier rating under Rapier', () => {
    const text = openTab('Rapier');
    expect(text).toContain('#5');
    expect(text).toContain('Single Rapier');
    expect(text).not.toContain('#9');
  });

  it('shows the Rapier and Dagger rating under Rapier & Dagger', () => {
    expect(openTab('Rapier & Dagger')).toContain('#9');
  });

  it('shows none under a weapon with no rating', () => {
    const text = openTab('Sabre');
    expect(text).not.toContain('#5');
    expect(text).not.toContain('#9');
  });
});
