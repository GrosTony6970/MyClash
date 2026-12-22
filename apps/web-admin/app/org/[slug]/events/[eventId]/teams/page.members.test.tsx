import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { statusPillClass } from '@myclash/ui';
import { EVENT_ID, type } from '../archived-page.fixtures';
import {
  LYON,
  READS,
  TEAMS,
  body,
  closePage,
  dialog,
  field,
  fill,
  listReads,
  open,
  press,
  refused,
  sent,
  settle,
  type Answer,
} from './teams-page.fixtures';

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/teams',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

afterEach(closePage);

/**
 * Slice 1c-2a: the dialog names an existing team's members. Anna Martin holds seat 1 of Lyon;
 * Dan Roux is on Paris Steel; Ben Durand has no MyClash profile, so rule 8 cannot see him.
 */
const PERSONS = `/api/v1/events/${EVENT_ID}/persons`;
const person = (
  id: string,
  givenName: string,
  familyName: string,
  globalPersonId: string | null,
) => ({
  id,
  eventId: EVENT_ID,
  givenName,
  familyName,
  clubLabel: null,
  globalPersonId,
});
const member = (personId: string, name: string, position: number | null, checked = true) => ({
  personId,
  name,
  position,
  captain: false,
  checked,
});
const ANNA = member('p-anna', 'Anna Martin', 1);
const PARIS = {
  ...LYON,
  id: 'team-2',
  name: 'Paris Steel',
  slug: 'paris-steel',
  seed: 2,
  members: [member('p-dan', 'Dan Roux', 1)],
};
const lyonWith = (...members: Array<ReturnType<typeof member>>) => ({ ...LYON, members });
const NAMED_READS = {
  ...READS,
  [TEAMS]: [lyonWith(ANNA), PARIS],
  [PERSONS]: [
    person('p-anna', 'Anna', 'Martin', 'gp-anna'),
    person('p-ben', 'Ben', 'Durand', null),
    person('p-chloe', 'Chloé', 'Petit', 'gp-chloe'),
    person('p-dan', 'Dan', 'Roux', 'gp-dan'),
  ],
};
// `:scope`: the picker's own list sits inside a seat's row.
const seatRows = () => [...field('team-seats').querySelectorAll(':scope > li')];
const reserveRows = () => [...field('team-reserves').querySelectorAll(':scope > li')];
const candidates = () => [
  ...field('team-person-picker').querySelectorAll<HTMLButtonElement>(':scope li button'),
];
/** A row's button as a screen reader names it: its `aria-label`, else its text. */
const buttonName = (row: Element) => {
  const button = row.querySelector(':scope > div button')!;
  return button.getAttribute('aria-label') ?? button.textContent;
};
const addReserve = () =>
  [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Add a reserve')!;
/** Opens the picker with `open`, searches `query`, and picks `name`. */
async function pick(open: () => Promise<void>, query: string, name: string) {
  await open();
  await fill('team-person-search', query);
  await press(name, field('team-person-picker'));
}

describe('the members of a team', () => {
  it('names a seat, a reserve and the captain: the members write first, then the new name', async () => {
    await open(NAMED_READS);
    await press('Edit');
    expect(seatRows().map((row) => row.textContent)).toEqual([
      'Fighter 1Anna MartinRemove',
      'Fighter 2Not protectedAdd',
      'Fighter 3Not protectedAdd',
    ]);
    await pick(() => press('Add', seatRows()[1]!), 'ben', 'Ben Durand');
    // Ben has no MyClash profile: marked before the save (call 9).
    expect(seatRows()[1]!.textContent).toBe('Fighter 2Ben DurandNot protectedRemove');
    await pick(() => press('Add a reserve', dialog()!), 'chlo', 'Chloé Petit');
    expect(reserveRows().map((row) => row.textContent)).toEqual(['Chloé PetitRemove']);
    // Any named member can be captain, a Reserve too (ruling 1121).
    await act(async () => type(field<HTMLSelectElement>('team-captain'), 'p-chloe'));
    await fill('team-name', 'Lyon Steel');
    await press('Save', dialog()!);

    expect(sent).toEqual([
      {
        method: 'PUT',
        path: `${TEAMS}/team-1/members`,
        body: {
          size: 3,
          seats: [
            { position: 1, personId: 'p-anna' },
            { position: 2, personId: 'p-ben' },
          ],
          reserves: ['p-chloe'],
          captainPersonId: 'p-chloe',
          // Lyon as the dialog loaded it.
          expected: {
            size: 3,
            members: [{ personId: 'p-anna', position: 1, captain: false }],
          },
        },
      },
      {
        method: 'PATCH',
        path: `${TEAMS}/team-1`,
        body: { name: 'Lyon Steel' },
      },
    ]);
  });

  it('offers no member of this team, and lists another team’s with its name, not to pick', async () => {
    await open(NAMED_READS);
    await press('Edit');
    await press('Add', seatRows()[1]!);
    await fill('team-person-search', 'anna');
    expect(candidates()).toEqual([]);
    await fill('team-person-search', 'dan');
    // Off, not disabled: the keyboard reaches it, and its name reads "Already on Paris Steel".
    expect(
      candidates().map((b) => [b.textContent, b.getAttribute('aria-disabled'), b.disabled]),
    ).toEqual([['Dan RouxAlready on Paris Steel', 'true', false]]);
    await act(async () => candidates()[0]!.click());
    expect(seatRows()[1]!.querySelector(':scope > div')!.textContent).toBe(
      'Fighter 2Not protectedAdd',
    );
    // Anna removed from her seat is offered again.
    await press('Remove', seatRows()[0]!);
    await fill('team-person-search', 'anna');
    expect(candidates().map((b) => b.textContent)).toEqual(['Anna Martin']);
  });

  // Ruling 1115: seats and Reserves are at most 10 together.
  it('closes Add a reserve once seats and reserves make 10', async () => {
    const off = () => addReserve().getAttribute('aria-disabled') === 'true';
    await open(NAMED_READS);
    await press('Edit');
    expect(off()).toBe(false);
    await fill('team-size', '10');
    expect(off()).toBe(true);
    await fill('team-size', '9');
    await pick(() => press('Add a reserve', dialog()!), 'ben', 'Ben Durand');
    expect(off()).toBe(true);
    // Off, it opens no picker.
    await press('Add a reserve', dialog()!);
    expect(dialog()!.querySelector('[data-testid="team-person-picker"]')).toBeNull();
  });

  // Ruling 1115's reason is read with the button, not only in a tooltip.
  it('says beside Add a reserve why it is off, and ties the words to the button', async () => {
    await open(NAMED_READS);
    await press('Edit');
    await fill('team-size', '10');
    const reason = document.getElementById(addReserve().getAttribute('aria-describedby') ?? '');
    expect(addReserve().disabled).toBe(false);
    expect(reason?.textContent).toBe('A team has at most 10 seats and reserves together.');
    expect(addReserve().title).toBe('');
  });

  // Ruling 1115: the server refuses the smaller size while seat 3 is named.
  it('keeps a named seat above the size in sight, marked, until it is emptied', async () => {
    await open({ ...NAMED_READS, [TEAMS]: [lyonWith(member('p-anna', 'Anna Martin', 3)), PARIS] });
    await press('Edit');
    await fill('team-size', '2');
    expect(seatRows().map((row) => row.textContent)).toEqual([
      'Fighter 1Not protectedAdd',
      'Fighter 2Not protectedAdd',
      'Fighter 3Anna MartinAbove the team size: empty it.Remove',
    ]);
    await press('Remove', seatRows()[2]!);
    expect(seatRows()).toHaveLength(2);
    await press('Save', dialog()!);
    expect(sent[0]!.body).toMatchObject({ size: 2, seats: [], reserves: [] });
  });

  it('marks each place rule 8 cannot see, and says what the mark means', async () => {
    const chloe = member('p-chloe', 'Chloé Petit', null, false);
    const ben = member('p-ben', 'Ben Durand', 2, false);
    await open({ ...NAMED_READS, [TEAMS]: [lyonWith(ANNA, ben, chloe), PARIS] });
    await press('Edit');
    const marked = (rows: Element[]) =>
      rows.map((row) => row.textContent?.includes('Not protected'));
    expect(marked(seatRows())).toEqual([false, true, true]);
    expect(marked(reserveRows())).toEqual([true]);
    expect(dialog()?.textContent).toContain(
      'Not protected: MyClash cannot stop this Fighter refereeing while the team fights.',
    );
  });

  it('names each seat’s button by its seat, and the Person on Remove', async () => {
    const chloe = member('p-chloe', 'Chloé Petit', null);
    await open({ ...NAMED_READS, [TEAMS]: [lyonWith(ANNA, chloe), PARIS] });
    await press('Edit');
    expect([...seatRows(), ...reserveRows()].map((row) => buttonName(row))).toEqual([
      'Remove Anna Martin from Fighter 1',
      'Add a member to Fighter 2',
      'Add a member to Fighter 3',
      'Remove Chloé Petit from the reserves',
    ]);
  });

  it('names them in French too', async () => {
    await open(NAMED_READS, undefined, 'fr');
    await press('Modifier');
    expect(seatRows().map((row) => buttonName(row))).toEqual([
      'Retirer Anna Martin du poste Combattant 1',
      'Ajouter un membre au poste Combattant 2',
      'Ajouter un membre au poste Combattant 3',
    ]);
  });

  it('moves the focus to the search on open, and back to the button that opened it', async () => {
    await open(NAMED_READS);
    await press('Edit');
    const seat2 = seatRows()[1]!.querySelector('button')!;
    await press('Add', seatRows()[1]!);
    expect(document.activeElement).toBe(field('team-person-search'));
    await press('Close', field('team-person-picker'));
    expect(document.activeElement).toBe(seat2);
    // After a pick, the same button, now Remove, holds the focus.
    await pick(() => press('Add', seatRows()[1]!), 'ben', 'Ben Durand');
    expect(document.activeElement).toBe(seat2);
    expect(buttonName(seatRows()[1]!)).toBe('Remove Ben Durand from Fighter 2');
    await pick(() => press('Add a reserve', dialog()!), 'chlo', 'Chloé Petit');
    expect(document.activeElement).toBe(addReserve());
  });

  // DESIGN.md: StatusBadge is the status chip, and the only one.
  it('draws the mark as the shared status chip', async () => {
    await open(NAMED_READS);
    await press('Edit');
    const chip = [...seatRows()[1]!.querySelectorAll('span')].find(
      (span) => span.textContent === 'Not protected',
    );
    expect(chip?.className).toContain(statusPillClass('ready', 'light', { size: 'sm' }));
  });

  it('says nothing of protection for a team rule 8 sees whole', async () => {
    await open({ ...NAMED_READS, [TEAMS]: [{ ...lyonWith(ANNA), size: 1 }, PARIS] });
    await press('Edit');
    expect(dialog()?.textContent).not.toContain('Not protected');
  });

  // Call 19: the list is read again while the dialog is open (here, after a logo upload) and now
  // holds another organiser's roster. A save with no member change sends no members write.
  it('compares the roster with the team as it was loaded, not as the list now holds it', async () => {
    await open();
    await press('Edit');
    const read = vi.mocked(apiRequest).getMockImplementation()!;
    vi.mocked(apiRequest).mockImplementation(async (base, path, init) =>
      path === TEAMS && !init?.method
        ? ({ ok: true, data: [lyonWith(ANNA)] } as Answer)
        : read(base, path, init),
    );
    const before = listReads();
    const picker = field<HTMLInputElement>('team-logo-file');
    const file = new File(['x'], 'lyon.png', { type: 'image/png' });
    Object.defineProperty(picker, 'files', { value: [file], configurable: true });
    await act(async () => picker.dispatchEvent(new Event('change', { bubbles: true })));
    await settle();
    expect(listReads()).toBe(before + 1);
    // The dialog keeps the form as typed: seat 1 is still empty there.
    expect(seatRows()[0]!.textContent).toBe('Fighter 1Not protectedAdd');
    await fill('team-name', 'Lyon Blades II');
    await press('Save', dialog()!);
    expect(sent.map((write) => `${write.method} ${write.path}`)).toEqual([
      `POST ${TEAMS}/team-1/logo`,
      `PATCH ${TEAMS}/team-1`,
    ]);
  });

  it('says a refusal with its names in French, and sends nothing after it', async () => {
    const params = { personName: 'Ben Durand', teamName: 'Paris Steel' };
    await open(
      NAMED_READS,
      refused(409, 'CONFLICT', { reason: 'team_member_elsewhere', params }),
      'fr',
    );
    await press('Modifier');
    await pick(() => press('Ajouter', seatRows()[1]!), 'ben', 'Ben Durand');
    await press('Enregistrer', dialog()!);
    expect(sent.map((write) => write.method)).toEqual(['PUT']);
    expect(dialog()?.textContent).toContain('Ben Durand est déjà dans Paris Steel.');
    expect(body().textContent).not.toContain('An English reason');
  });

  it.each([
    ['team_member_gone', {}, 'A person you named was deleted. Close and open the team again.'],
    ['team_member_of_event', {}, 'A person you named is not on this event.'],
    [
      'team_seat_above_size',
      { seat: 4, size: 3, personName: 'Ben Durand' },
      'Seat 4 holds Ben Durand: empty it before the team has 3 seats.',
    ],
    // The name could not be read: said without it.
    [
      'team_seat_above_size',
      { seat: 4, size: 3 },
      'A seat above the team size holds a person: empty it first.',
    ],
    [
      'team_members_cap',
      { size: 8, reserves: 3 },
      'A team has at most 10 seats and reserves together.',
    ],
    [
      'team_member_elsewhere',
      { personName: 'Ben Durand', teamName: 'Paris Steel' },
      'Ben Durand is already on Paris Steel.',
    ],
    // The race whose other team changed since names nobody.
    ['team_member_elsewhere', {}, 'A person you named is on another team of this tournament.'],
    [
      'team_bout_running',
      undefined,
      'A bout of this team is running: its members cannot change now.',
    ],
  ])(
    'says the members write’s 409 %s in words, with its names %j',
    async (reason, params, sentence) => {
      await open(NAMED_READS, refused(409, 'CONFLICT', { reason, ...(params ? { params } : {}) }));
      await press('Edit');
      await fill('team-size', '4');
      await press('Save', dialog()!);
      expect(sent.map((write) => write.method)).toEqual(['PUT']);
      expect(dialog()?.textContent).toContain(sentence);
      expect(body().textContent).not.toContain('An English reason');
    },
  );
});
