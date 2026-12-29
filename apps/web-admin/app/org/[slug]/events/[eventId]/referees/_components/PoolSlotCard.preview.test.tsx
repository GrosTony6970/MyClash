/**
 * A plan of auto-assign on a card, before it is applied: who comes carries "Proposed", who goes is
 * named, and nothing is offered on a place the plan moves, since what it shows is not saved.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { PoolSlotCard, type PoolCardConflict, type PoolCardRoleSlot } from './PoolSlotCard';

const holder = (name: string, bouts: number, isProposal = false) => ({
  personId: `gp-${name}`,
  displayName: name,
  bouts,
  ...(isProposal ? { isProposal: true as const } : {}),
});
const place = (over: Partial<PoolCardRoleSlot> = {}): PoolCardRoleSlot => {
  const [first] = over.holders ?? [];
  return {
    slotIndex: 1,
    displayName: null,
    role: 'arbitre_declarant',
    assignment: first ? { ...first, id: 'a-1', isProposal: first.isProposal === true } : null,
    holders: [],
    boutsHeld: (over.holders ?? []).reduce((sum, h) => sum + h.bouts, 0),
    missingReasons: [],
    ...over,
  };
};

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

async function draw(
  slot: PoolCardRoleSlot,
  locale: 'en' | 'fr' = 'en',
  conflictFor?: (personId: string) => PoolCardConflict | undefined,
) {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <PoolSlotCard
          timeZone="America/New_York"
          pool={{
            id: 'pool-3',
            name: 'Pool 3',
            tournamentName: 'Longsword',
            scheduledStart: null,
            scheduledEnd: null,
            boutCount: 10,
            members: [],
            roleSlots: [slot],
          }}
          liceName={null}
          isReadOnly={false}
          busy={false}
          skillNameById={new Map()}
          skillColorById={new Map()}
          onAssignClick={vi.fn()}
          onUnassign={vi.fn()}
          {...(conflictFor ? { conflictFor } : {})}
        />
      </I18nProvider>,
    );
  });
}
const people = () => [...container.querySelectorAll('li')].map((li) => li.textContent);
const buttons = () => [...container.querySelectorAll('button')].map((b) => b.textContent);

describe('a plan on the screen', () => {
  it.each([
    ['en', 'RaeProposed', 'Taken off: Bob'],
    ['fr', 'RaeProjet', 'Retiré du poste : Bob'],
  ] as const)(
    'says who comes and who goes, and offers nothing (%s)',
    async (locale, comes, goes) => {
      await draw(
        place({ holders: [holder('Rae', 10, true)], leaving: [{ displayName: 'Bob' }] }),
        locale,
      );
      expect(people()).toEqual([comes]);
      expect(container.textContent).toContain(goes);
      expect(buttons()).toEqual([]);
    },
  );

  it('puts whoever comes on the empty bouts beside the one who keeps the others', async () => {
    await draw(place({ holders: [holder('Marc', 7), holder('Rae', 3, true)] }));
    expect(people()).toEqual(['Marc7 of 10 bouts', 'Rae3 of 10 boutsProposed']);
    expect(buttons()).toEqual([]);
  });

  it('a place that loses its referee says who goes, and why nobody was found', async () => {
    await draw(place({ leaving: [{ displayName: '' }], missingReasons: ['no_qualified_users'] }));
    expect(container.textContent).toContain('Taken off: Unknown referee');
    expect(container.innerHTML).toContain('bg-red-50');
    expect(buttons()).toEqual([]);
  });

  it('a place the plan leaves alone keeps its buttons', async () => {
    await draw(place({ holders: [holder('Marc', 7)] }));
    expect(buttons()).toEqual(['Assign', 'Unassign']);
  });

  it('a verdict on a duty of today is not said of somebody the plan puts there', async () => {
    const red: PoolCardConflict = {
      level: 'impossible',
      reasons: [
        {
          code: 'fights_overlap',
          level: 'impossible',
          against: { kind: 'match', id: 'm', label: 'LSW-P1-M01' },
          confirmed: false,
        },
      ],
    };
    await draw(place({ holders: [holder('Rae', 10, true)] }), 'en', () => red);
    expect(container.textContent).not.toContain('LSW-P1-M01');
    await draw(place({ holders: [holder('Rae', 10)] }), 'en', () => red);
    expect(container.textContent).toContain('LSW-P1-M01');
  });
});
