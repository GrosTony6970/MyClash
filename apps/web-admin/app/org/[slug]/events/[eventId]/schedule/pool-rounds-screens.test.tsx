import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import {
  PoolSlotCard,
  type PoolCardPool,
  type PoolCardRoleSlot,
} from '../referees/_components/PoolSlotCard';
import { PoolTimelineGrid } from '../pools/_tabs/_components/PoolTimelineGrid';
import { MatchChip } from './MatchChip';
import type { ScheduleMatch } from './schedule-types';

/**
 * The admin screens of a Tournament of two pool rounds (S2 part 2, Task 18). Pool 5 is round 2's,
 * prepared: its bouts have no names yet. The referee board's card and the referee timeline name it
 * with its round; the schedule's chip says "to be decided" for a side with no name, never "?".
 */
const TITLE = 'Timeline';
const EMPTY = 'Nothing';

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function draw(node: React.ReactNode, locale: 'en' | 'fr' = 'en') {
  await act(async () => {
    root.render(<I18nProvider locale={locale}>{node}</I18nProvider>);
  });
}

const CARD: PoolCardPool<PoolCardRoleSlot> = {
  id: 'pool-5',
  name: 'Pool 5',
  poolRound: 2,
  tournamentName: 'Longsword',
  scheduledStart: null,
  scheduledEnd: null,
  boutCount: 0,
  members: [],
  roleSlots: [],
};

describe('the admin screens of two pool rounds', () => {
  it("the referee board's card names Pool 5 with its round", async () => {
    await draw(
      <PoolSlotCard
        timeZone="Europe/Paris"
        pool={CARD}
        liceName={null}
        isReadOnly={false}
        busy={false}
        skillNameById={new Map()}
        skillColorById={new Map()}
        onAssignClick={() => undefined}
        onUnassign={() => undefined}
      />,
    );
    expect(container.textContent).toContain('Longsword – Pool 5 · Round 2');
  });

  it('the referee timeline names it with its round, in French too', async () => {
    const pool = {
      id: 'pool-5',
      name: 'Poule 5',
      round: 2,
      tournamentId: 't-1',
      tournamentName: 'Longsword',
      scheduledStart: '2026-12-19T12:30:00.000Z',
      scheduledEnd: null,
      liceName: 'Piste 1',
      filledSlotCount: 0,
      totalSlotCount: 1,
    };
    await draw(
      <PoolTimelineGrid
        pools={[pool]}
        breaks={[]}
        title={TITLE}
        emptyLabel={EMPTY}
        timeZone="Europe/Paris"
        eventId="event-1"
      />,
      'fr',
    );
    expect(container.textContent).toContain('Poule 5 · Tour 2');
  });

  // S2 part 3, Task 14: Pool 5 is round 2's Lower Pool.
  it("the referee board's card and the timeline name its level too", async () => {
    await draw(
      <PoolSlotCard
        timeZone="Europe/Paris"
        pool={{ ...CARD, poolTier: 'lower' }}
        liceName={null}
        isReadOnly={false}
        busy={false}
        skillNameById={new Map()}
        skillColorById={new Map()}
        onAssignClick={() => undefined}
        onUnassign={() => undefined}
      />,
    );
    expect(container.textContent).toContain('Longsword – Pool 5 · Round 2 · Lower');

    const pool = {
      id: 'pool-5',
      name: 'Poule 5',
      round: 2,
      tier: 'lower' as const,
      tournamentId: 't-1',
      tournamentName: 'Longsword',
      scheduledStart: '2026-12-19T12:30:00.000Z',
      scheduledEnd: null,
      liceName: 'Piste 1',
      filledSlotCount: 0,
      totalSlotCount: 1,
    };
    await draw(
      <PoolTimelineGrid
        pools={[pool]}
        breaks={[]}
        title={TITLE}
        emptyLabel={EMPTY}
        timeZone="Europe/Paris"
        eventId="event-1"
      />,
      'fr',
    );
    expect(container.textContent).toContain('Poule 5 · Tour 2 · Niveau inférieur');
  });

  it('a bout of a prepared Pool: its sides are "to be decided"', async () => {
    const bout = {
      id: 'm-1',
      roundCode: 'LSW-P5-M1',
      matchNumberLabel: 'L1-P5-M01',
      redFighterName: null,
      blueFighterName: null,
      phaseType: 'pool',
    } as ScheduleMatch;
    await draw(
      <MatchChip
        match={bout}
        saving={false}
        onDragStart={() => undefined}
        onDragEnd={() => undefined}
      />,
    );
    expect(container.textContent).toContain('To be decided');
    expect(container.textContent).not.toContain('?');
  });
});
