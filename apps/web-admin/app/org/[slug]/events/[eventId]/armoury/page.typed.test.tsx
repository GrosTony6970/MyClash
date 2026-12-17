import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type { ArmouryCallView, CallRoll, CallSeat } from '@myclash/types/armoury';
import { ARCHIVED_EVENT, EVENTS_READ, EVENT_ID } from '../archived-page.fixtures';
import {
  ARMOURY,
  CALL,
  CALL_VIEW,
  READS,
  SEATS,
  VIEW_WITH_CALL,
  body,
  buttons,
  closePage,
  open,
  press,
  rows,
  sent,
  type Answer,
} from './armoury-page.fixtures';

/**
 * "Type the dice" and "Fix" (armoury plan, Task 4.2; spec calls 6 and 8, ruling 1423). Call c1
 * holds bout m1: Lyon A (Anna 1, Ben 2, number 3 empty) against Dijon B (Xavier, Yann, Zoé).
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/armoury',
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

const ANNA = { matchId: 'm1', teamId: 'team-1', number: 1 };
const withCall = (call: ArmouryCallView) => ({ ...READS, [ARMOURY]: VIEW_WITH_CALL, [CALL]: call });
const answered = (call: ArmouryCallView) => () => ({ ok: true, data: call }) as Answer;
const rowOf = (name: string) =>
  [...body().querySelectorAll<HTMLElement>('[data-testid="call-row"]')].find((row) =>
    row.textContent?.includes(name),
  )!;
const dialog = () => body().querySelector<HTMLElement>('[role="dialog"]')!;

/** Types `text` into a field as a person would: React reads the native value setter. */
async function typeInto(field: HTMLInputElement | HTMLSelectElement, text: string) {
  const proto = field instanceof HTMLInputElement ? HTMLInputElement : HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(
      new Event(field instanceof HTMLInputElement ? 'input' : 'change', { bubbles: true }),
    );
  });
}
const saveIn = (within: ParentNode, label: string) =>
  press(
    'Save',
    [...within.querySelectorAll('form')].find((f) => f.querySelector(`[aria-label="${label}"]`))!,
  );

const roll = (seq: number, s: CallSeat, more: Partial<CallRoll>): CallRoll => ({
  seq,
  matchId: s.matchId,
  teamId: s.teamId,
  number: s.number,
  kind: 'initiative',
  fixesSeq: null,
  face: null,
  faces: 20,
  weapon: null,
  typed: false,
  ...more,
});

describe('"Type the dice"', () => {
  it('a typed 14 sends a typed initiative for her; saved, the field is empty for a tie', async () => {
    const after = {
      ...CALL_VIEW,
      seen: 1,
      seats: SEATS.map((s, at) => (at === 0 ? { ...s, initiative: [14] } : s)),
    };
    await open(withCall(CALL_VIEW), answered(after));
    await press('Type the dice');
    const label = 'Next initiative face of Anna (1)';
    const field = () => body().querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
    await typeInto(field(), '14');
    await saveIn(rowOf('Anna (1)'), label);
    expect(sent.map((s) => (s.body as { action: unknown }).action)).toEqual([
      { kind: 'typed-initiative', seat: ANNA, face: 14 },
    ]);
    expect(field().value).toBe('');
  });

  it('a weapon rolled while typing: her list shows it', async () => {
    const rolled = SEATS.map((s, at) => ({ ...s, initiative: [20 - at] }));
    const before = { ...CALL_VIEW, seen: 6, seats: rolled };
    const after = { ...before, seen: 7, seats: rolled.map((s) => ({ ...s, weapon: 'Sabre' })) };
    await open(withCall(before), answered(after));
    await press('Type the dice');
    await press('Roll for everyone');
    const select = body().querySelector<HTMLSelectElement>('[aria-label="Weapon of Anna (1)"]')!;
    expect(select.value).toBe('Sabre');
  });

  it('21 and 0 are refused in the field with the sentence, and send nothing, EN and FR', async () => {
    for (const [locale, sentence, label] of [
      ['en', 'A 20-sided dice gives 1 to 20.', 'Next initiative face of Anna (1)'],
      ['fr', 'Un dé à 20 faces donne 1 à 20.', "Prochaine face d'initiative de Anna (1)"],
    ] as const) {
      await open(withCall(CALL_VIEW), answered(CALL_VIEW), locale);
      await press(locale === 'en' ? 'Type the dice' : 'Saisir les dés');
      const field = body().querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
      for (const wrong of ['21', '0']) {
        await typeInto(field, wrong);
        await press(locale === 'en' ? 'Save' : 'Enregistrer', field.form!);
        expect(field.form!.querySelector('[role="alert"]')?.textContent).toBe(sentence);
        expect(field.getAttribute('aria-invalid')).toBe('true');
      }
      expect(sent).toEqual([]);
      closePage();
    }
  });

  it('a third Rapier on a stock of 2: sent, kept, and the row says so', async () => {
    const stock = [
      { name: 'Longsword', count: 2 },
      { name: 'Rapier', count: 2 },
    ];
    const two = SEATS.map((s, at) => ({
      ...s,
      initiative: [20 - at],
      weapon: at < 2 ? 'Rapier' : null,
    }));
    const before = { ...CALL_VIEW, seen: 6, stock, seats: two };
    const after = {
      ...before,
      seats: two.map((s, at) => (at === 2 ? { ...s, weapon: 'Rapier' } : s)),
    };
    await open(withCall(before), answered(after));
    await press('Type the dice');
    // Two Rapiers of two: the rack is at 0, not over.
    expect(rowOf('Anna (1)').textContent).not.toContain('more than the rack holds');
    const select = body().querySelector<HTMLSelectElement>('[aria-label="Weapon of Number 3"]')!;
    await typeInto(select, 'Rapier');
    await saveIn(rowOf('Number 3'), 'Weapon of Number 3');
    expect(sent.map((s) => (s.body as { action: unknown }).action)).toEqual([
      { kind: 'set', seat: { matchId: 'm1', teamId: 'team-1', number: 3 }, weapon: 'Rapier' },
    ]);
    expect(rowOf('Number 3').textContent).toContain('Rapier: more than the rack holds');
    expect(rowOf('Xavier').textContent).not.toContain('more than the rack holds');
    // Her own weapon saved again: nothing to send.
    await saveIn(rowOf('Anna (1)'), 'Weapon of Anna (1)');
    expect(sent).toHaveLength(1);
  });

  it('a seat with a typed weapon and no initiative sorts last in the queue (call 8)', async () => {
    const seats = SEATS.map((s, at) =>
      at === 0 ? { ...s, weapon: 'Sabre' } : { ...s, initiative: [20 - at] },
    );
    await open(withCall({ ...CALL_VIEW, seen: 6, seats }));
    expect(rows().at(-1)?.[1]).toBe('Anna (1)');
    expect(rows().at(-1)?.[5]).toBe('Sabre');
  });
});

describe('"Fix" (ruling 1423)', () => {
  /** Anna rolled 14, then 11 on a tie; Ben 9. */
  const TIED: ArmouryCallView = {
    ...CALL_VIEW,
    seen: 3,
    seats: SEATS.map((s, at) => ({
      ...s,
      initiative: at === 0 ? [14, 11] : at === 1 ? [9] : [],
    })),
    rolls: [
      roll(4, SEATS[0]!, { face: 14 }),
      roll(5, SEATS[1]!, { face: 9 }),
      roll(7, SEATS[0]!, { face: 11 }),
    ],
  };

  it('changing her first face from 14 to 17 sends that roll’s seq; the unchanged face sends nothing', async () => {
    await open(withCall(TIED), answered(TIED));
    await press('Fix', rowOf('Anna (1)'));
    expect(dialog().textContent).toContain('Fix the initiative of Anna (1)');
    const first = dialog().querySelector<HTMLInputElement>('[aria-label="1st roll: face"]')!;
    const again = dialog().querySelector<HTMLInputElement>('[aria-label="again: face"]')!;
    expect([first.value, again.value]).toEqual(['14', '11']);
    await typeInto(first, '17');
    await press('Save', first.form!);
    expect(sent.map((s) => (s.body as { action: unknown }).action)).toEqual([
      { kind: 'fix-initiative', seat: ANNA, seq: 4, face: 17 },
    ]);
    await press('Fix', rowOf('Anna (1)'));
    await press(
      'Save',
      dialog().querySelector<HTMLInputElement>('[aria-label="again: face"]')!.form!,
    );
    expect(sent).toHaveLength(1);
  });

  it('21 is refused in the field', async () => {
    await open(withCall(TIED), answered(TIED));
    await press('Fix', rowOf('Anna (1)'));
    const first = dialog().querySelector<HTMLInputElement>('[aria-label="1st roll: face"]')!;
    await typeInto(first, '21');
    await press('Save', first.form!);
    expect(first.form!.textContent).toContain('A 20-sided dice gives 1 to 20.');
    expect(sent).toEqual([]);
  });

  it('a Fighter holding a weapon: her weapon stays, said in one sentence, EN and FR', async () => {
    const holding = {
      ...TIED,
      seats: TIED.seats.map((s, at) => (at === 0 ? { ...s, weapon: 'Sabre' } : s)),
    };
    await open(withCall(holding));
    await press('Fix', rowOf('Anna (1)'));
    expect(dialog().textContent).toContain(
      'Her weapon stays. Roll again, Exchange or Set by hand changes it.',
    );
    closePage();
    await open(withCall(holding), undefined, 'fr');
    await press('Corriger', rowOf('Anna (1)'));
    expect(dialog().textContent).toContain(
      'Son arme reste. Relancer, Échanger ou Choisir à la main la change.',
    );
    closePage();
    await open(withCall(TIED));
    await press('Fix', rowOf('Anna (1)'));
    expect(dialog().textContent).not.toContain('Her weapon stays');
  });

  it('a row with no initiative has no "Fix"', async () => {
    await open(withCall(TIED));
    expect(buttons(rowOf('Xavier')).map((b) => b.textContent)).not.toContain('Fix');
    expect(buttons(rowOf('Ben (2)')).map((b) => b.textContent)).toContain('Fix');
  });

  it('a read-only Event: "Fix" and "Type the dice" are off', async () => {
    await open({
      ...withCall(TIED),
      [`/api/v1/events/${EVENT_ID}`]: ARCHIVED_EVENT,
      [EVENTS_READ]: [ARCHIVED_EVENT],
    });
    const fieldset = body().querySelector('fieldset')!;
    expect(fieldset.disabled).toBe(true);
    const inFieldset = buttons(fieldset).map((b) => b.textContent);
    expect(inFieldset).toEqual(expect.arrayContaining(['Fix', 'Type the dice']));
  });
});
