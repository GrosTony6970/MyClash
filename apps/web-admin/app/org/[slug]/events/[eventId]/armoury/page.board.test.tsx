import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type { ArmouryCallView } from '@myclash/types/armoury';
import { ARCHIVED_EVENT, EVENTS_READ, EVENT_ID } from '../archived-page.fixtures';
import {
  ARMOURY,
  CALL,
  CALL_VIEW,
  POOLS,
  POOLS_READ,
  READS,
  SEATS,
  VIEW_WITH_CALL,
  body,
  buttons,
  closePage,
  open,
  press,
  readsOf,
  refused,
  rows,
  sent,
  settle,
  testIdText,
  text,
  type Answer,
} from './armoury-page.fixtures';

/**
 * Steps 2 and 3 of a call (spec "An Armoury call"): the queue, "Roll for everyone", the rack, the
 * corrections, and the answers a press can get. Call c1 holds bout m1: Lyon A (Anna 1, Ben 2,
 * number 3 empty) against Dijon B.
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

const ROLLS = `${CALL}/rolls`;
const withCall = (call: ArmouryCallView) => ({ ...READS, [ARMOURY]: VIEW_WITH_CALL, [CALL]: call });
const answered = (call: ArmouryCallView) => () => ({ ok: true, data: call }) as Answer;

/** Every seat rolled once, all different: no tie stands. */
const ROLLED: ArmouryCallView = {
  ...CALL_VIEW,
  seen: 6,
  seats: SEATS.map((s, at) => ({ ...s, initiative: [20 - at] })),
};

describe('the queue', () => {
  it('an unnamed seat reads "Number 3" in Lyon A’s row (Review Focus 2)', async () => {
    await open(withCall(CALL_VIEW));
    expect(rows().map((cells) => cells.slice(1, 3))).toContainEqual(['Number 3', 'Lyon A']);
    expect(rows().map((cells) => cells[1])).toContain('Anna (1)');
  });

  it('a weapon that left the stock still shows; the rack lists the stock’s types only (Review Focus 1)', async () => {
    const seats = ROLLED.seats.map((s, at) => (at === 0 ? { ...s, weapon: 'Dussack' } : s));
    await open(withCall({ ...ROLLED, seats }));
    expect(rows()[0]?.[5]).toBe('Dussack');
    expect(testIdText('rack')).toBe('Longsword 5Rapier 5Sabre 3');
  });

  it('a count given past the stock reads below zero, in the danger tone', async () => {
    const seats = ROLLED.seats.map((s, at) => (at < 4 ? { ...s, weapon: 'Sabre' } : s));
    await open(withCall({ ...ROLLED, seats }));
    const sabre = [...body().querySelectorAll('[data-testid="rack"] li')].at(-1)!;
    expect(sabre.textContent).toBe('Sabre -1');
    expect(sabre.className).toContain('text-danger');
  });

  it('a tie that stands is marked "tied" on both rows', async () => {
    const seats = ROLLED.seats.map((s, at) => (at < 2 ? { ...s, initiative: [14] } : s));
    await open(withCall({ ...ROLLED, seats }));
    const tied = rows().filter((cells) => cells[1]?.endsWith('tied'));
    expect(tied.map((cells) => cells[1])).toEqual(['Anna (1)tied', 'Ben (2)tied']);
  });
});

describe('"Roll for everyone"', () => {
  it('sends the initiative for all, with the step the page saw', async () => {
    await open(withCall({ ...CALL_VIEW, seen: 4 }), answered(ROLLED));
    await press('Roll for everyone');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      method: 'POST',
      path: ROLLS,
      body: { seen: 4, action: { kind: 'initiative', seats: 'all' } },
    });
  });

  it('once every seat rolled and no tie stands: the weapons for all', async () => {
    await open(withCall(ROLLED), answered(ROLLED));
    await press('Roll for everyone');
    expect(sent[0]?.body).toMatchObject({ seen: 6, action: { kind: 'weapon', seats: 'all' } });
  });

  it('a tie that stands: the initiative again', async () => {
    const seats = ROLLED.seats.map((s, at) => (at < 2 ? { ...s, initiative: [14] } : s));
    await open(withCall({ ...ROLLED, seats }), answered(ROLLED));
    await press('Roll for everyone');
    expect(sent[0]?.body).toMatchObject({ action: { kind: 'initiative', seats: 'all' } });
  });

  it('a double click sends one press; the button is busy until the answer lands', async () => {
    let release: (answer: Answer) => void = () => undefined;
    const held = new Promise<Answer>((resolve) => (release = resolve));
    await open(withCall(CALL_VIEW), () => held as never);
    const rollAll = () => buttons().find((b) => b.textContent === 'Roll for everyone')!;
    await act(async () => {
      rollAll().click();
      rollAll().click();
    });
    await settle();
    expect(sent).toHaveLength(1);
    expect(rollAll().getAttribute('aria-busy')).toBe('true');
    expect(rollAll().disabled).toBe(true);
    await act(async () => release({ ok: true, data: ROLLED } as Answer));
    await settle();
    expect(rollAll().getAttribute('aria-busy')).toBeNull();
    expect(rollAll().disabled).toBe(false);
  });

  it('every Fighter holds a weapon: nothing left to roll, the button is off', async () => {
    const seats = ROLLED.seats.map((s) => ({ ...s, weapon: 'Longsword' }));
    await open(withCall({ ...ROLLED, seats }));
    expect(buttons().find((b) => b.textContent === 'Roll for everyone')?.disabled).toBe(true);
  });
});

describe('the answers to a press', () => {
  it('409 armoury_call_moved: one read of the call, and the sentence', async () => {
    await open(withCall(CALL_VIEW), () => refused(409, 'armoury_call_moved'));
    const before = readsOf(CALL);
    await press('Roll for everyone');
    expect(readsOf(CALL)).toBe(before + 1);
    expect(text()).toContain('The call has moved: it shows as it stands now.');
    expect(text()).not.toContain('An English reason');
  });

  it('a 503: "Try again" resends the same press, its clientUuid and its step unchanged', async () => {
    let answer: Answer = refused(503, null);
    await open(withCall(CALL_VIEW), () => answer);
    await press('Roll for everyone');
    answer = { ok: true, data: ROLLED } as Answer;
    await press('Try again');
    expect(sent).toHaveLength(2);
    expect(sent[1]?.body).toEqual(sent[0]?.body);
    expect(buttons().some((b) => b.textContent === 'Try again')).toBe(false);
  });

  it('a refusal the press cannot get past: its sentence, and no "Try again"', async () => {
    await open(withCall(CALL_VIEW), () => refused(409, 'armoury_rack_empty'));
    await press('Roll for everyone');
    expect(text()).toContain('The rack is empty: this Fighter gets no weapon.');
    expect(buttons().some((b) => b.textContent === 'Try again')).toBe(false);
  });

  it('a 403: every control is disabled', async () => {
    await open(withCall(CALL_VIEW), () => refused(403, null));
    await press('Roll for everyone');
    expect(body().querySelector('fieldset')?.disabled).toBe(true);
  });
});

describe('the corrections of a row (call 5)', () => {
  const holding: ArmouryCallView = {
    ...ROLLED,
    seats: ROLLED.seats.map((s, at) => ({
      ...s,
      weapon: at < 2 ? ['Rapier', 'Sabre'][at]! : null,
    })),
  };
  const annaRow = () =>
    [...body().querySelectorAll<HTMLElement>('[data-testid="call-row"]')].find((row) =>
      row.textContent?.includes('Anna (1)'),
    )!;
  const anna = { matchId: 'm1', teamId: 'team-1', number: 1 };
  const ben = { matchId: 'm1', teamId: 'team-1', number: 2 };

  it('"Roll again" sends a weapon press for her alone', async () => {
    await open(withCall(holding), answered(holding));
    await press('Roll again', annaRow());
    expect(sent[0]?.body).toMatchObject({ action: { kind: 'weapon', seats: [anna] } });
  });

  it('"Exchange" with Ben sends the two Fighters', async () => {
    await open(withCall(holding), answered(holding));
    await press('Exchange', annaRow());
    const dialog = body().querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Exchange the weapon of Anna (1)');
    await press('Save', dialog);
    expect(sent[0]?.body).toMatchObject({ action: { kind: 'exchange', seats: [anna, ben] } });
  });

  it('"Set by hand" on a row with no weapon sends the type picked', async () => {
    await open(withCall(holding), answered(holding));
    const row = [...body().querySelectorAll<HTMLElement>('[data-testid="call-row"]')].find((r) =>
      r.textContent?.includes('Number 3'),
    )!;
    // No weapon: no "Roll again", no "Exchange"; she rolled, so "Fix" (ruling 1423).
    expect(buttons(row).map((b) => b.textContent)).toEqual(['Set by hand', 'Fix']);
    await press('Set by hand', row);
    const dialog = body().querySelector<HTMLElement>('[role="dialog"]')!;
    const select = dialog.querySelector('select')!;
    await act(async () => {
      select.value = 'Sabre';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await press('Save', dialog);
    expect(sent[0]?.body).toMatchObject({
      action: {
        kind: 'set',
        seat: { matchId: 'm1', teamId: 'team-1', number: 3 },
        weapon: 'Sabre',
      },
    });
  });
});

describe('a read-only Event', () => {
  it('nothing that writes is enabled; the call tabs stay open (reading)', async () => {
    await open({
      ...withCall(CALL_VIEW),
      [`/api/v1/events/${EVENT_ID}`]: ARCHIVED_EVENT,
      [EVENTS_READ]: [ARCHIVED_EVENT],
    });
    const fieldset = body().querySelector('fieldset');
    expect(fieldset?.disabled).toBe(true);
    expect(buttons(fieldset!).length).toBeGreaterThan(0);
    const tab = (label: string) => buttons().find((b) => b.textContent === label);
    expect(tab('Call 1')?.disabled).toBe(false);
    expect(tab('New call')?.disabled).toBe(true);
  });
});

describe('reading again', () => {
  const showTab = () =>
    act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

  it('the tab shown again reads the view and the call again', async () => {
    await open(withCall(CALL_VIEW));
    const [view, call] = [readsOf(ARMOURY), readsOf(CALL)];
    await showTab();
    await settle();
    expect([readsOf(ARMOURY), readsOf(CALL)]).toEqual([view + 1, call + 1]);
  });

  it('"New call" reads the bouts again, and ticks from that read: Pool 2 now ticks its bout 2', async () => {
    let pools: unknown = POOLS;
    await open({ ...withCall(CALL_VIEW), [POOLS_READ]: () => pools });
    // Bout m3, Pool 2's first, ended since the page read the bouts.
    pools = POOLS.map((p, at) =>
      at === 1 ? { ...p, matches: [{ ...p.matches[0]!, status: 'completed' }, p.matches[1]!] } : p,
    );
    await press('New call');
    expect(text()).not.toContain('LSW-M3');
    const ticked = [...body().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(
      ticked.filter((box) => box.checked).map((box) => box.parentElement?.textContent),
    ).toEqual([
      'LSW-M2 · Dijon B – Lyon A',
      'LSW-M4 · Grenoble D – Paris C',
      'LSW-M5 · Annecy E – Nice F',
    ]);
  });

  it('THE RACE: a press answered after a later read is dropped; the read’s answer shows', async () => {
    let callNow: ArmouryCallView = CALL_VIEW;
    let release: (answer: Answer) => void = () => undefined;
    const held = new Promise<Answer>((resolve) => (release = resolve));
    await open({ ...withCall(CALL_VIEW), [CALL]: () => callNow }, () => held as never);
    await press('Roll for everyone');
    callNow = { ...ROLLED, seats: ROLLED.seats.map((s) => ({ ...s, weapon: 'Rapier' })) };
    await showTab();
    await settle();
    await act(async () => release({ ok: true, data: ROLLED } as Answer));
    await settle();
    expect(rows().map((cells) => cells[5])).toEqual(Array(6).fill('Rapier'));
  });
});
