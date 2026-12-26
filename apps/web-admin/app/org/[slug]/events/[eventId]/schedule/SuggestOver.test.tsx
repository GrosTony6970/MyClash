import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FitProposal, PartOver, SuggestConfig } from '@myclash/types';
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
const onApply = vi.fn();
async function draw(
  over: PartOver[],
  locale: 'en' | 'fr' = 'en',
  proposals: FitProposal[] | null = null,
) {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <SuggestOver over={over} proposals={proposals} disabled={false} onApply={onApply} />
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

  const later = { dayEndTime: '20:00' } as SuggestConfig;
  const END: FitProposal = {
    changes: [{ step: 'day_end', value: '20:00' }],
    sheet: later,
    gives: 120,
    enough: false,
  };
  const BOTH: FitProposal = {
    changes: [...END.changes, { step: 'pool_bouts', value: 1 }],
    sheet: { ...later, poolMatchDurationMinutes: 5 },
    gives: 160,
    enough: true,
  };

  it('lists the ways to make it fit, and applies the sheet of the one clicked', async () => {
    const lines = await draw(OVER, 'en', [END, BOTH]);
    expect(lines.slice(4)).toEqual([
      'To make it fit:',
      'End at 20:00 · gives 2 h 00Apply',
      'End at 20:00 + Pool bouts 1 min shorter · it all fitsApply',
    ]);
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons[1]!.getAttribute('aria-label')).toBe(
      'Apply: End at 20:00 + Pool bouts 1 min shorter',
    );
    await act(async () => buttons[1]!.click());
    expect(onApply).toHaveBeenCalledExactlyOnceWith(BOTH.sheet);
  });

  it('says so when nothing it may propose is enough', async () => {
    expect((await draw(OVER, 'en', [END])).at(-1)).toBe(
      'Even together, these changes are not enough. Add pistes or a day, or plan fewer bouts.',
    );
  });

  it('proposes nothing once the sheet has changed', async () => {
    await draw(OVER, 'en', null);
    expect(container.querySelector('button')).toBeNull();
    expect(container.textContent).not.toContain('To make it fit');
  });

  it('shows nothing when all of it fits', async () => {
    await draw([]);
    expect(container.textContent).toBe('');
  });
});
