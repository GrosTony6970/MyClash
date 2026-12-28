import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BlockWarning } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { GenerateWarnings } from './GenerateWarnings';

/** Marie's Pools bar is 30 minutes and holds two hours of bouts. Generate says so, in her language. */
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

const POOLS: BlockWarning['bar'] = {
  blockType: 'competition',
  label: null,
  nameKind: null,
  competitionName: 'Sabre',
  competitionPhase: 'pool',
  competitionRound: 1,
  competitionRounds: 1,
};
const LUNCH: BlockWarning['bar'] = {
  ...POOLS,
  blockType: 'break',
  nameKind: 'lunch',
  competitionName: null,
  competitionPhase: null,
};
const warning = (code: BlockWarning['code'], bar = POOLS): BlockWarning => ({
  blockId: 'b-1',
  bar,
  code,
  suggestedEndTime: '19:00',
  overflowMinutes: 90,
  ...(code === 'past_day_end' && { bouts: 4 }),
});
function lines(warnings: BlockWarning[], locale: 'en' | 'fr' = 'en') {
  act(() =>
    root.render(
      <I18nProvider locale={locale}>
        <GenerateWarnings warnings={warnings} className="" />
      </I18nProvider>,
    ),
  );
  return [...container.querySelectorAll('li')].map((li) => li.textContent);
}

describe('what Generate has to say of the bars', () => {
  it('says each warning with the name of its bar', () => {
    expect(
      lines([
        warning('too_short'),
        warning('past_day_end'),
        warning('pushed_past_day_end', LUNCH),
        warning('day_not_in_event'),
        warning('pool_round_overlaps'),
      ]),
    ).toEqual([
      '⚠ Sabre — Pools: its bouts need 90 min more than this bar had. The bar is longer now, and the bars after it can start later.',
      '⚠ Sabre — Pools: the day ends at 19:00, so some of its matches have no place: 4. They wait with the unscheduled ones. Start earlier, end the day later, or move this bar to another day.',
      '⚠ Lunch break: the bars before it would push it past the end of the day (19:00), so it stays where it was.',
      '⚠ Sabre — Pools: this bar is on a day the Event does not have, so nothing was placed there.',
      '⚠ Sabre — Pools starts before the pool round before it ends: its Fighters are not known yet.',
    ]);
  });

  it('says it in French, the name of the bar too', () => {
    const [short, lunch] = lines(
      [warning('too_short'), warning('pushed_past_day_end', LUNCH)],
      'fr',
    );
    expect(short).toMatch(/^⚠ Sabre — Poules : ses combats demandent 90 min de plus/);
    expect(lunch).toMatch(/^⚠ Pause déjeuner : /);
  });

  it('shows nothing when there is nothing to say', () => {
    lines([]);
    expect(container.textContent).toBe('');
  });
});
