import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { PoolSlotCard, type PoolCardConflict, type PoolCardRoleSlot } from './PoolSlotCard';
import { countPlaces, isFilled, isIncomplete, replacesOf, roleFor } from './place-holders';

/**
 * Who holds a place, on the referee board's card (rulings 1064 and 1068). A Pool staffed bout by bout
 * read as "Unassigned"; now the card names everybody, with how many bouts, and an incomplete place
 * may be assigned again.
 */
const holder = (name: string, bouts: number) => ({
  personId: `gp-${name}`,
  displayName: name,
  bouts,
});

const place = (over: Partial<PoolCardRoleSlot> & { slotIndex: number }): PoolCardRoleSlot => {
  const first = over.holders?.[0];
  return {
    displayName: null,
    role: 'arbitre_declarant',
    assignment: first
      ? { id: `a-${first.displayName}`, displayName: first.displayName, personId: first.personId }
      : null,
    holders: [],
    boutsHeld: (over.holders ?? []).reduce((sum, h) => sum + h.bouts, 0),
    missingReasons: [],
    ...over,
  };
};

let container: HTMLDivElement;
let root: Root;
const onAssign = vi.fn();
const onUnassign = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  onAssign.mockReset();
  onUnassign.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function draw(
  roleSlots: PoolCardRoleSlot[],
  locale: 'en' | 'fr' = 'en',
  conflictFor?: (personId: string) => PoolCardConflict | undefined,
  over: Partial<Parameters<typeof PoolSlotCard<PoolCardRoleSlot>>[0]['pool']> = {},
  isReadOnly = false,
) {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <PoolSlotCard
          pool={{
            id: 'pool-3',
            name: 'Pool 3',
            tournamentName: 'Longsword',
            scheduledStart: null,
            scheduledEnd: null,
            boutCount: 10,
            members: [],
            roleSlots,
            ...over,
          }}
          liceName={null}
          isReadOnly={isReadOnly}
          busy={false}
          onClearPool={vi.fn()}
          skillNameById={new Map()}
          skillColorById={new Map()}
          onAssignClick={onAssign}
          onUnassign={onUnassign}
          {...(conflictFor ? { conflictFor } : {})}
        />
      </I18nProvider>,
    );
  });
}

const people = () => [...container.querySelectorAll('li')].map((li) => li.textContent);
const button = (name: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === name);

describe('a place of the referee board', () => {
  it('names one person alone when they are on every bout', async () => {
    await draw([place({ slotIndex: 1, holders: [holder('Paul', 10)] })]);
    expect(people()).toEqual(['Paul']);
    expect(button('Assign')).toBeUndefined();
    expect(button('Unassign')).toBeDefined();
  });

  it.each([
    ['en' as const, ['Marc7 of 10 bouts', 'Paul3 of 10 bouts']],
    ['fr' as const, ['Marc7 matchs sur 10', 'Paul3 matchs sur 10']],
  ])('names everybody who shares it, with how many bouts (%s)', async (locale, shown) => {
    await draw([place({ slotIndex: 1, holders: [holder('Marc', 7), holder('Paul', 3)] })], locale);
    expect(people()).toEqual(shown);
  });

  it.each([
    ['en' as const, ['Marc9 of 10 bouts', 'Paul1 of 10 bouts']],
    ['fr' as const, ['Marc9 matchs sur 10', 'Paul1 match sur 10']],
  ])('one bout is one bout (%s)', async (locale, shown) => {
    await draw([place({ slotIndex: 1, holders: [holder('Marc', 9), holder('Paul', 1)] })], locale);
    expect(people()).toEqual(shown);
  });

  const clear = () => container.querySelector('button[aria-label="Clear assignments"]');
  it('every bout started: no button, where one bout is corrected, and an empty place is no error', async () => {
    const slots = [
      place({ slotIndex: 1, holders: [holder('Paul', 3)] }),
      place({ slotIndex: 2, missingReasons: ['no_qualified_users'] }),
    ];
    await draw(slots);
    expect(clear()).not.toBeNull();
    expect(container.textContent).not.toContain('has started');
    expect(container.innerHTML).toContain('bg-red-50');

    for (const [kind, line] of [
      ['pool', 'Every bout has started. Change the referee of one bout on the Pools page.'],
      [
        'swiss',
        'Every bout has started. Change the referee of one bout in the list of bouts of the Swiss page.',
      ],
      ['bracket', 'This bout has started. Change its referee on the Bracket page.'],
      ['finals', 'This bout has started. Change its referee on the Bracket page.'],
    ] as const) {
      await draw(slots, 'en', undefined, { kind, everyBoutStarted: true });
      expect(container.textContent).toContain(line);
      expect(container.querySelectorAll('button')).toHaveLength(0);
      expect(container.innerHTML).not.toContain('bg-red-50');
    }
  });

  it('a locked or archived board does not say where to correct: nothing can be', async () => {
    await draw([place({ slotIndex: 1 })], 'en', undefined, { everyBoutStarted: true }, true);
    expect(container.textContent).not.toContain('has started');
  });

  it('an incomplete place says so, and may be assigned again', async () => {
    const slot = place({ slotIndex: 1, holders: [holder('Paul', 3)] });
    await draw([slot]);
    expect(people()).toEqual(['Paul3 of 10 bouts']);
    await act(async () => button('Assign')!.click());
    expect(onAssign).toHaveBeenCalledWith(slot);
    await act(async () => button('Unassign')!.click());
    expect(onUnassign).toHaveBeenCalledWith('a-Paul');
  });

  it('two assessors are two places with two names', async () => {
    await draw([
      place({ slotIndex: 1, role: 'arbitre_assesseur', holders: [holder('Anna', 10)] }),
      place({ slotIndex: 2, role: 'arbitre_assesseur', holders: [holder('Léo', 10)] }),
    ]);
    expect(people()).toEqual(['Anna', 'Léo']);
  });

  it('a proposal is still one name with its tag', async () => {
    await draw([
      place({
        slotIndex: 1,
        assignment: { id: 'x:preview', displayName: 'Rae', personId: 'gp-Rae', isProposal: true },
      }),
    ]);
    expect(people()).toEqual([]);
    expect(container.textContent).toContain('RaeProposed');
    expect(button('Assign')).toBeUndefined();
    // Nothing is stored yet: there is nobody to take off.
    expect(button('Unassign')).toBeUndefined();
  });

  it('says the conflict of each person of the place', async () => {
    const conflict = (label: string): PoolCardConflict => ({
      level: 'impossible',
      reasons: [
        {
          code: 'fights_overlap',
          level: 'impossible',
          against: { kind: 'match', id: 'm', label },
          confirmed: false,
        },
      ],
    });
    await draw(
      [place({ slotIndex: 1, holders: [holder('Marc', 7), holder('Paul', 3)] })],
      'en',
      (id) => (id === 'gp-Paul' ? conflict('LSW-P1-M01') : undefined),
    );
    expect(container.textContent).toContain('Paul · fights at the same time (LSW-P1-M01)');
    expect(container.textContent).not.toContain('Marc ·');
  });
});

describe('what a place needs, and whom an Assign replaces', () => {
  const held = (...holders: ReturnType<typeof holder>[]) =>
    place({ slotIndex: 1, role: 'assessor', holders });
  const accepts = (allowedSkillIds: string[], ...holders: ReturnType<typeof holder>[]) => ({
    ...held(...holders),
    allowedSkillIds,
  });
  const one = { roleSlots: [{ allowedSkillIds: ['director'] }, { allowedSkillIds: ['assessor'] }] };
  const two = {
    roleSlots: [{ allowedSkillIds: ['assessor'] }, { allowedSkillIds: ['table', 'assessor'] }],
  };

  it('a place is filled when somebody is on every bout, or proposed', () => {
    expect(isFilled(held(holder('Paul', 10)), 10)).toBe(true);
    expect(isFilled(held(holder('Paul', 3)), 10)).toBe(false);
    expect(isIncomplete(held(holder('Paul', 3)), 10)).toBe(true);
    expect(isFilled(held(), 10)).toBe(false);
    expect(isIncomplete(held(), 10)).toBe(false);
    // A Pool with no bout yet: whoever is put on it has the whole of it.
    expect(isFilled(held(holder('Paul', 0)), 0)).toBe(true);
    expect(isFilled({ ...held(), assignment: { id: 'x' } }, 10)).toBe(true);
  });

  it('once every bout has started, only the places somebody holds are counted', () => {
    const unit = { boutCount: 10, roleSlots: [held(holder('Paul', 10)), held(), held()] };
    expect(countPlaces(unit)).toEqual({ filled: 1, total: 3 });
    expect(countPlaces({ ...unit, everyBoutStarted: true })).toEqual({ filled: 1, total: 1 });
  });

  it('one place for the role: everybody who holds it, so nothing is named', () => {
    expect(replacesOf(one, accepts(['assessor'], holder('Paul', 3)), 'assessor')).toBeUndefined();
  });

  it('two places for the role: the people of this place, or nobody', () => {
    const shared = accepts(['assessor'], holder('Zoé', 7), holder('Léo', 3));
    expect(replacesOf(two, shared, 'assessor')).toEqual(['gp-Zoé', 'gp-Léo']);
    expect(replacesOf(two, accepts(['assessor']), 'assessor')).toEqual([]);
  });

  it('a place that accepts two roles: its people, who may hold it in the other one', () => {
    const either = accepts(['director', 'assessor'], holder('Marc', 2));
    expect(replacesOf({ roleSlots: [either] }, either, 'director')).toEqual(['gp-Marc']);
  });

  it('a candidate takes the first role of the place they have', () => {
    const either = { role: 'director', allowedSkillIds: ['director', 'assessor'] };
    const having = (...roles: string[]) => ({ qualifications: roles.map((role) => ({ role })) });
    expect(roleFor(either, having('assessor'))).toBe('assessor');
    expect(roleFor(either, having('table', 'assessor', 'director'))).toBe('director');
    expect(roleFor(either, having('table'))).toBe('director');
  });
});
