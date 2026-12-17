import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type { ArmouryCallView } from '@myclash/types/armoury';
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
  rowOf,
  saveIn,
  sent,
  settle,
  typeInto,
  type Answer,
} from './armoury-page.fixtures';

/**
 * The slice-4 review of the Armoury page: one press out at a time must leave a trace (every
 * control that sends one waits, review #1, #4); typing the dice keeps the keyboard's place (#2);
 * a held weapon that left the stock still shows in its list (#6). Call c1 holds bout m1: Lyon A
 * (Anna 1, Ben 2, number 3 empty) against Dijon B (Xavier, Yann, Zoé).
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

const withCall = (call: ArmouryCallView) => ({ ...READS, [ARMOURY]: VIEW_WITH_CALL, [CALL]: call });
const answered = (call: ArmouryCallView) => () => ({ ok: true, data: call }) as Answer;
const labelled = (label: string) => body().querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
/** Every Fighter rolled once, all different: the queue is the order. */
const ROLLED: ArmouryCallView = {
  ...CALL_VIEW,
  seen: 6,
  seats: SEATS.map((s, at) => ({ ...s, initiative: [20 - at] })),
};

/** A press whose answer waits until `release`. */
function heldAnswer() {
  let release: (answer: Answer) => void = () => undefined;
  const held = new Promise<Answer>((resolve) => (release = resolve));
  return { answer: () => held as never, release: (a: Answer) => act(async () => release(a)) };
}

describe('one press out at a time leaves a trace', () => {
  it('a typed face out: every other Save and "Done" wait, then are free again', async () => {
    const { answer, release } = heldAnswer();
    await open(withCall(CALL_VIEW), answer);
    await press('Type the dice');
    await typeInto(labelled('Next initiative face of Anna (1)') as HTMLInputElement, '14');
    await saveIn(rowOf('Anna (1)'), 'Next initiative face of Anna (1)');
    const ben = () => labelled('Save the initiative of Ben (2)') as HTMLButtonElement;
    const benWeapon = () => labelled('Save the weapon of Ben (2)') as HTMLButtonElement;
    const done = () => buttons().find((b) => b.textContent === 'Done')!;
    expect([ben().disabled, benWeapon().disabled, done().disabled]).toEqual([true, true, true]);
    await release({ ok: true, data: CALL_VIEW } as Answer);
    await settle();
    expect([ben().disabled, benWeapon().disabled, done().disabled]).toEqual([false, false, false]);
    expect(sent).toHaveLength(1);
  });

  it('a "Roll again" out: the other rows’ corrections and a dialog’s Save wait', async () => {
    const holding = { ...ROLLED, seats: ROLLED.seats.map((s) => ({ ...s, weapon: 'Sabre' })) };
    const { answer, release } = heldAnswer();
    await open(withCall(holding), answer);
    await press('Set by hand', rowOf('Ben (2)'));
    await press('Roll again', rowOf('Anna (1)'));
    const rollAgain = buttons(rowOf('Xavier')).find((b) => b.textContent === 'Roll again')!;
    const save = buttons(body().querySelector('[role="dialog"]')!).find(
      (b) => b.textContent === 'Save',
    )!;
    expect([rollAgain.disabled, save.disabled]).toEqual([true, true]);
    await release({ ok: true, data: holding } as Answer);
    await settle();
    expect(save.disabled).toBe(false);
  });
});

describe('typing the dice keeps the keyboard’s place (review #2)', () => {
  it('a face saved: the focus goes to the next Fighter by order with none', async () => {
    const after = {
      ...CALL_VIEW,
      seen: 1,
      seats: SEATS.map((s, at) => (at === 0 ? { ...s, initiative: [14] } : s)),
    };
    await open(withCall(CALL_VIEW), answered(after));
    await press('Type the dice');
    await typeInto(labelled('Next initiative face of Anna (1)') as HTMLInputElement, '14');
    await saveIn(rowOf('Anna (1)'), 'Next initiative face of Anna (1)');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Next initiative face of Ben (2)',
    );
  });

  it('a weapon saved: the focus goes to the next of the queue with none', async () => {
    const after = {
      ...ROLLED,
      seen: 7,
      seats: ROLLED.seats.map((s, at) => (at === 0 ? { ...s, weapon: 'Sabre' } : s)),
    };
    await open(withCall(ROLLED), answered(after));
    await press('Type the dice');
    await typeInto(labelled('Weapon of Anna (1)') as HTMLSelectElement, 'Sabre');
    await saveIn(rowOf('Anna (1)'), 'Weapon of Anna (1)');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Weapon of Ben (2)');
  });
});

describe('a held weapon that left the stock (review #6)', () => {
  it('shows in her list; picking a stock type sends it', async () => {
    const seats = ROLLED.seats.map((s, at) => (at === 0 ? { ...s, weapon: 'Dussack' } : s));
    await open(withCall({ ...ROLLED, seats }), answered(ROLLED));
    await press('Type the dice');
    const list = labelled('Weapon of Anna (1)') as HTMLSelectElement;
    expect(list.value).toBe('Dussack');
    await typeInto(list, 'Longsword');
    await saveIn(rowOf('Anna (1)'), 'Weapon of Anna (1)');
    expect(sent.map((s) => (s.body as { action: unknown }).action)).toEqual([
      { kind: 'set', seat: { matchId: 'm1', teamId: 'team-1', number: 1 }, weapon: 'Longsword' },
    ]);
  });
});
