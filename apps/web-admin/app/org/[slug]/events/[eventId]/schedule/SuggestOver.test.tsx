import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartOver } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { SuggestOver } from './SuggestOver';

/** The Autumn Open runs on Saturday only, and its bouts need more. The planner says what is left out. */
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

const part = (over: Partial<PartOver>): PartOver => ({
  competitionId: 't-1',
  competitionName: 'Sabre',
  competitionPhase: 'bracket',
  competitionRound: 1,
  competitionRounds: 1,
  minutes: 65,
  leftOut: true,
  ...over,
});
async function draw(over: PartOver[], locale: 'en' | 'fr' = 'en') {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <SuggestOver over={over} />
      </I18nProvider>,
    );
  });
  return [...container.querySelectorAll('p, li')].map((node) => node.textContent);
}
const OVER = [
  part({ competitionPhase: 'pool', minutes: 40, leftOut: false }),
  part({}),
  part({ competitionPhase: 'finals', minutes: 55 }),
];

describe("what the Event's days cannot hold", () => {
  it('says how much is missing, what is cut short and what is left out', async () => {
    expect(await draw(OVER)).toEqual([
      "This does not fit in the Event's days: 2 h 40 too much.",
      'Cut short: Sabre — Pools, 40 min missing',
      'Left out: Sabre — Bracket, 1 h 05',
      'Left out: Sabre — Finals, 55 min',
    ]);
  });

  it('says it in French', async () => {
    expect((await draw(OVER, 'fr'))[0]).toBe(
      "Cela ne tient pas dans les jours de l'événement : 2 h 40 de trop.",
    );
  });

  it('shows nothing when all of it fits', async () => {
    await draw([]);
    expect(container.textContent).toBe('');
  });
});
