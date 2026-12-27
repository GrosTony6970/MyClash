// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import { ZERO_WEAPON_STAT, type FighterPlacement } from '@/lib/weapon-stats';
import { FighterStatsPanel } from './FighterStatsPanel';

/**
 * The medals of a profile: the places on MyClash and the ones the Fighter wrote, under each tab. The big
 * screen says the "Global" count of the same Fighter, by the same function (ruling 1826).
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

const placed = (place: number | null, weapon: string) => ({ place, weapon }) as FighterPlacement;
const written = (rank: number, weapon: string) => ({
  competition: 'Open de Lyon',
  year: 2025,
  rank,
  weapon,
});

/** Under a tab: "🥇 2 Gold medals" and so on, read as the three numbers. */
function medalsUnder(tab: string): string[] {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <I18nProvider locale="en">
        <FighterStatsPanel
          fighter={{
            weapons: [],
            hemaRatingsId: null,
            hemaRatings: null,
            medals: [written(1, 'Sabre'), written(3, 'Longsword'), written(5, 'Sabre')],
          }}
          career={{
            stats: { overall: ZERO_WEAPON_STAT, byWeapon: [] },
            tournamentPlacements: [
              placed(1, 'Longsword'),
              placed(2, 'Sabre'),
              placed(4, 'Sabre'),
              placed(null, 'Longsword'),
            ],
          }}
          refereeStats={null}
        />
      </I18nProvider>,
    ),
  );
  const button = [...host.querySelectorAll('button')].find((one) => one.textContent === tab)!;
  act(() => button.click());
  return [...(host.textContent ?? '').matchAll(/(?:🥇|🥈|🥉)(\d+)/gu)].map(([, count]) => count!);
}

describe('the medals under a tab', () => {
  it('Global counts every weapon, places and written medals together', () => {
    expect(medalsUnder('Global')).toEqual(['2', '1', '1']);
  });

  it('a weapon counts its own', () => {
    expect(medalsUnder('Longsword')).toEqual(['1', '0', '1']);
  });
});
