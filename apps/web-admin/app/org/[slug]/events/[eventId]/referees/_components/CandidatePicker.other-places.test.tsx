/**
 * What the window of a place says of the unit's OTHER places: who leaves one with this one, and who
 * cannot take this one because she is in another. The server says both (`otherPlacesOf`).
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { CandidatePicker } from './CandidatePicker';
import type { AssignmentBoardRoleSlot } from './useAssignmentBoard';

const ZOE = {
  personId: 'gp-1',
  userId: null,
  displayName: 'Zoé Vert',
  clubLabel: null,
  qualifications: [],
  boutsThatDay: null,
};
const SLOT: AssignmentBoardRoleSlot = {
  slotIndex: 1,
  displayName: 'First place',
  allowedSkillIds: ['arbitre_declarant', 'custom-8f2a'],
  role: 'arbitre_declarant',
  assignment: null,
  holders: [{ personId: 'gp-9', displayName: 'Marc Noir', bouts: 7 }],
  boutsHeld: 7,
  missingReasons: [],
  candidates: { recommended: [ZOE], warning: [], blocked: [] },
  alsoLeave: [{ displayName: 'Marc Noir', role: 'custom-8f2a', slotIndex: 2 }],
};
const SECOND = { ...SLOT, slotIndex: 2, displayName: null, role: 'arbitre_assesseur' };

let container: HTMLDivElement;
let root: Root;
async function open(slot: AssignmentBoardRoleSlot, locale: 'en' | 'fr' = 'en') {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <CandidatePicker
          pool={{ name: 'Pool A', tournamentName: 'Longsword', roleSlots: [slot, SECOND] }}
          slot={slot}
          skillNameById={new Map([['custom-8f2a', 'Ring steward']])}
          refusal={null}
          busy={false}
          onAssign={vi.fn()}
          onCancel={vi.fn()}
        />
      </I18nProvider>,
    );
  });
}
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const dialog = () => document.body.querySelector('[role="dialog"]')!;

describe('who leaves another place with this one', () => {
  it.each([
    [
      'en',
      'If the new referee takes the role “Ring steward”, Marc Noir also leaves the place “Assessor referee”.',
    ],
    [
      'fr',
      'Si le nouvel arbitre prend le rôle « Ring steward », Marc Noir quitte aussi le poste « Arbitre assesseur ».',
    ],
  ] as const)('is said before the choice, in %s', async (locale, words) => {
    await open(SLOT, locale);
    expect(dialog().textContent).toContain(words);
  });

  it('is not said for the empty bouts: nobody is replaced there', async () => {
    await open({ ...SLOT, emptyBouts: { count: 3, candidates: SLOT.candidates } });
    const radios = dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]');
    await act(async () => radios[0]!.click());
    expect(dialog().textContent).toContain('Zoé Vert');
    expect(dialog().textContent).not.toContain('also leaves');
    await act(async () => radios[1]!.click());
    expect(dialog().textContent).toContain('also leaves');
  });
});

it('somebody in another place in this role is greyed out, with the reason', async () => {
  const blocked = [{ ...ZOE, reasons: [{ code: 'other_place' as const, label: '' }] }];
  await open({ ...SLOT, candidates: { recommended: [], warning: [], blocked } });
  expect(dialog().querySelector('li')!.textContent).toContain(
    'already holds this role on at least one of these bouts',
  );
  expect(dialog().querySelector('li button')).toBeNull();
});
