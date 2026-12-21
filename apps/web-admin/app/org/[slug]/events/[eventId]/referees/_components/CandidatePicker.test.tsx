import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { BoardCandidatePicker } from './BoardCandidatePicker';
import type { AssignPick } from './assign-referee';
import { CandidatePicker } from './CandidatePicker';
import { filterCandidates } from './candidate-filter';
import type { AssignAnswer, AssignmentBoardRoleSlot, PickerCandidate } from './useAssignmentBoard';

/**
 * The assign-a-referee picker lists every referee of the Event in three groups. With
 * forty of them, a named referee was a scroll away (quick win O9): a search field,
 * focused when the picker opens, keeps the people whose name or club matches.
 */

const candidate = (personId: string, displayName: string, clubLabel: string | null) =>
  ({
    personId,
    userId: null,
    displayName,
    clubLabel,
    qualifications: [],
    boutsThatDay: null,
  }) satisfies PickerCandidate;

const GERALDINE = candidate('gp-1', 'Géraldine Roux', 'Lyon HEMA');
const MARC = candidate('gp-2', 'Marc Petit', 'Grenoble AMHE');
const ANA = { ...candidate('gp-3', 'Ana Lyon', null), reasons: [] };
const TOM = { ...candidate('gp-4', 'Tom Faure', 'Lyon HEMA'), reasons: [] };

const SLOT: AssignmentBoardRoleSlot = {
  slotIndex: 0,
  displayName: 'Main referee',
  allowedSkillIds: ['main'],
  role: 'main',
  assignment: null,
  holders: [],
  boutsHeld: 0,
  missingReasons: [],
  candidates: { recommended: [GERALDINE, MARC], warning: [ANA], blocked: [TOM] },
};

describe('filterCandidates', () => {
  it('keeps everybody for an empty query', () => {
    expect(filterCandidates([GERALDINE, MARC], '  ')).toEqual([GERALDINE, MARC]);
  });

  it('matches the name with no accent, and the club', () => {
    expect(filterCandidates([GERALDINE, MARC], 'geral')).toEqual([GERALDINE]);
    expect(filterCandidates([GERALDINE, MARC], 'grenoble')).toEqual([MARC]);
  });

  it('needs every word, in any order', () => {
    expect(filterCandidates([GERALDINE, MARC, TOM], 'lyon roux')).toEqual([GERALDINE]);
  });
});

describe('the picker search', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <CandidatePicker
            pool={{ name: 'Pool A', tournamentName: 'Longsword', roleSlots: [SLOT] }}
            slot={SLOT}
            skillNameById={new Map()}
            refusal={null}
            busy={false}
            onAssign={vi.fn()}
            onCancel={vi.fn()}
          />
        </I18nProvider>,
      );
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const field = () => document.body.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  const names = () =>
    [...document.body.querySelectorAll('[role="dialog"] li p:first-child')].map(
      (p) => p.textContent,
    );
  const search = async (value: string) => {
    await act(async () => {
      const proto = Object.getPrototypeOf(field()) as object;
      Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field(), value);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('opens with every candidate and the search field focused, with a name', () => {
    expect(names()).toEqual(['Géraldine Roux', 'Marc Petit', 'Ana Lyon', 'Tom Faure']);
    expect(document.activeElement).toBe(field());
    expect(field().getAttribute('aria-label')).toBe('Search referees');
  });

  it('keeps the matches of every group, and counts what it shows', async () => {
    await search('lyon');
    expect(names()).toEqual(['Géraldine Roux', 'Ana Lyon', 'Tom Faure']);
    expect(document.body.textContent).toContain('Recommended (1)');
    expect(document.body.textContent).toContain('Needs confirmation (1)');
    expect(document.body.textContent).toContain('Not possible (1)');
  });

  it('says so when nobody matches', async () => {
    await search('zorro');
    expect(names()).toEqual([]);
    expect(document.body.textContent).toContain('No referee matches "zorro".');
  });
});

/**
 * A refused assignment showed its reason on the page, BEHIND the open picker's backdrop
 * (quick win O8): the organiser clicked again and met the same refusal. The picker of a
 * board now shows the reason inside itself, and sends one assignment at a time.
 */
const SAVED: AssignAnswer = { assigned: true, refusal: null };
/** The first candidate, on the slot of these tests. */
const PICK: AssignPick = {
  poolId: 'pool-a',
  slotIndex: 0,
  role: 'main',
  personId: 'gp-1',
  confirm: false,
  replaces: undefined,
};
const refused = (refusal: string): AssignAnswer => ({ assigned: false, refusal });

describe('the picker of a board', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onClose = vi.fn();

  async function open(
    manualAssign: (pick: AssignPick) => Promise<AssignAnswer>,
    busy = false,
    slot: AssignmentBoardRoleSlot = SLOT,
    roleSlots = [slot],
    { kind = 'pool', locale = 'en' }: { kind?: 'pool' | 'swiss'; locale?: 'en' | 'fr' } = {},
  ) {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    onClose.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider locale={locale}>
          <BoardCandidatePicker
            target={{
              pool: { id: 'pool-a', kind, name: 'Pool A', tournamentName: 'Longsword', roleSlots },
              slot,
            }}
            manualAssign={manualAssign}
            busy={busy}
            skillNameById={new Map([['custom-8f2a', 'Ring steward']])}
            onClose={onClose}
          />
        </I18nProvider>,
      );
    });
  }
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const pickButtons = () => [
    ...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] li button'),
  ];
  const pickFirst = async () => {
    await act(async () => pickButtons()[0]!.click());
  };

  it('shows a refusal inside the picker, and stays open', async () => {
    const assign = vi.fn(async () => refused('Géraldine fights at that time'));
    await open(assign);
    await pickFirst();
    expect(assign).toHaveBeenCalledWith(PICK);
    expect(document.body.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(
      'Géraldine fights at that time',
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes once the assignment is saved', async () => {
    await open(vi.fn(async () => SAVED));
    await pickFirst();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('sends one assignment at a time: a second click while the first is out sends nothing', async () => {
    let land: (answer: AssignAnswer) => void = () => undefined;
    const assign = vi.fn(
      () =>
        new Promise<AssignAnswer>((resolve) => {
          land = resolve;
        }),
    );
    await open(assign);
    await pickFirst();
    expect(pickButtons().every((button) => button.disabled)).toBe(true);
    await act(async () => pickButtons()[1]!.click());
    expect(assign).toHaveBeenCalledTimes(1);
    await act(async () => land(refused('refused')));
    expect(pickButtons().every((button) => !button.disabled)).toBe(true);
  });

  it('sends one assignment for two clicks that land before the screen draws again', async () => {
    const assign = vi.fn(() => new Promise<AssignAnswer>(() => undefined));
    await open(assign);
    await act(async () => {
      pickButtons()[0]!.click();
      pickButtons()[1]!.click();
    });
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('cannot be cancelled while an assignment is out: its refusal would show nowhere', async () => {
    await open(vi.fn(() => new Promise<AssignAnswer>(() => undefined)));
    await pickFirst();
    const cancel = [
      ...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ].find((b) => b.textContent === 'Cancel')!;
    expect(cancel.disabled).toBe(true);
  });

  it("names the slot by its role's name, and a role whose name is gone as removed", async () => {
    const title = () => document.body.querySelector('[role="dialog"] h2')?.textContent;
    await open(
      vi.fn(async () => SAVED),
      false,
      { ...SLOT, displayName: null, role: 'custom-8f2a' },
    );
    expect(title()).toBe('Pool A - Ring steward');
    act(() => root.unmount());
    container.remove();
    await open(
      vi.fn(async () => SAVED),
      false,
      { ...SLOT, displayName: null, role: 'custom-0bad' },
    );
    expect(title()).toBe('Pool A - Role removed');
  });

  it('offers nothing to pick while the board is busy', async () => {
    await open(
      vi.fn(async () => SAVED),
      true,
    );
    expect(pickButtons().length).toBeGreaterThan(0);
    expect(pickButtons().every((button) => button.disabled)).toBe(true);
  });

  it('says whom the pick replaces, and names them when two places take the role', async () => {
    const held = {
      ...SLOT,
      assignment: null,
      holders: [{ personId: 'gp-9', displayName: 'Paul Blanc', bouts: 3 }],
      boutsHeld: 3,
    };
    const assign = vi.fn(async () => ({ assigned: true as const, refusal: null }));
    await open(assign, false, held, [held, SLOT]);
    expect(document.body.textContent).toContain(
      'Replaces: Paul Blanc. Bouts that have started keep their referee.',
    );
    await pickFirst();
    expect(assign).toHaveBeenCalledWith({ ...PICK, replaces: ['gp-9'] });
  });

  describe('a place somebody holds on some of its bouts: which bouts? (1072)', () => {
    /** Marc directs the Pool but for his own three bouts, which are empty. */
    const PARTIAL = {
      ...SLOT,
      assignment: null,
      holders: [{ personId: 'gp-9', displayName: 'Marc Noir', bouts: 7 }],
      boutsHeld: 7,
      // Tom is busy for the whole Pool, and free for the empty bouts.
      emptyBouts: {
        count: 3,
        candidates: { recommended: [TOM], warning: [], blocked: [{ ...MARC, reasons: [] }] },
      },
    };
    const radios = () => [
      ...document.body.querySelectorAll<HTMLInputElement>('[role="dialog"] input[type="radio"]'),
    ];
    const choose = (at: number) => act(async () => radios()[at]!.click());
    const people = () =>
      [...document.body.querySelectorAll('[role="dialog"] li p:first-child')].map(
        (p) => p.textContent,
      );
    const text = () => document.body.querySelector('[role="dialog"]')!.textContent;

    it('asks first: nothing is chosen, and nobody is offered yet', async () => {
      await open(
        vi.fn(async () => SAVED),
        false,
        PARTIAL,
      );
      expect(document.body.querySelector('[role="dialog"] legend')?.textContent).toBe(
        'Which bouts?',
      );
      expect(radios().map((radio) => [radio.closest('label')?.textContent, radio.checked])).toEqual(
        [
          ['The 3 empty boutsNobody is replaced.', false],
          ['The whole PoolEvery bout that has not started.', false],
        ],
      );
      expect(people()).toEqual([]);
      expect(text()).not.toContain('Replaces');
    });

    it('the empty bouts: who may take those, and nobody is replaced', async () => {
      const assign = vi.fn(async () => SAVED);
      await open(assign, false, PARTIAL);
      await choose(0);
      expect(people()).toEqual(['Tom Faure', 'Marc Petit']);
      expect(text()).not.toContain('Replaces');
      await pickFirst();
      expect(assign).toHaveBeenCalledWith({
        ...PICK,
        personId: 'gp-4',
        replaces: undefined,
        onlyEmptyBouts: true,
      });
    });

    it('the whole Pool: the list follows, and says whom the pick replaces', async () => {
      const assign = vi.fn(async () => SAVED);
      await open(assign, false, PARTIAL, [PARTIAL, SLOT]);
      await choose(0);
      await choose(1);
      expect(people()).toEqual(['Géraldine Roux', 'Marc Petit', 'Ana Lyon', 'Tom Faure']);
      expect(text()).toContain('Replaces: Marc Noir. Bouts that have started keep their referee.');
      await pickFirst();
      expect(assign).toHaveBeenCalledWith({ ...PICK, replaces: ['gp-9'] });
    });

    it('one empty bout, in a Swiss round, in French', async () => {
      const one = { ...PARTIAL, emptyBouts: { ...PARTIAL.emptyBouts, count: 1 } };
      await open(
        vi.fn(async () => SAVED),
        false,
        one,
        [one],
        { kind: 'swiss', locale: 'fr' },
      );
      expect(text()).toContain('Quels matchs ?');
      expect(text()).toContain('Le match où ce poste est videPersonne n’est remplacé.');
      expect(text()).toContain('Toute la rondeTous les matchs qui n’ont pas commencé.');
    });

    it('an empty place and a complete one ask nothing', async () => {
      await open(vi.fn(async () => SAVED));
      expect(radios()).toEqual([]);
      expect(people()).toHaveLength(4);
    });
  });

  it('a place that accepts two roles: the pick takes the one they have, and names whom it replaces', async () => {
    const assessor = { ...GERALDINE, qualifications: [{ role: 'assessor', rating: null }] };
    const either = {
      ...SLOT,
      allowedSkillIds: ['main', 'assessor'],
      candidates: { ...SLOT.candidates, recommended: [assessor] },
    };
    const assign = vi.fn(async () => SAVED);
    await open(assign, false, either);
    await pickFirst();
    expect(assign).toHaveBeenCalledWith({ ...PICK, role: 'assessor', replaces: [] });
  });

  it('says nothing on an empty place, and replaces nobody when another place has the role', async () => {
    const assign = vi.fn(async () => ({ assigned: true as const, refusal: null }));
    await open(assign, false, SLOT, [SLOT, SLOT]);
    expect(document.body.textContent).not.toContain('Replaces');
    await pickFirst();
    expect(assign).toHaveBeenCalledWith({ ...PICK, replaces: [] });
  });
});
