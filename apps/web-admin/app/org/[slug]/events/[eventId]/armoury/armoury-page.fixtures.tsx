/**
 * The Armoury page, opened in a test: its reads, and every write it sends. The test file owns its
 * `vi.mock` calls (hoisted per file): `next/navigation` (`eventId: 'ev1'`), `next/link`,
 * `@/lib/api-url` answering `http://api.test`, and `@myclash/api-client` with `apiRequest: vi.fn()`.
 *
 * Team Mixed holds an Armoury of 13 weapons (Longsword 5, Rapier 5, Sabre 3) and three Pools of two
 * teams of 3: Lyon A and Dijon B, Paris C and Grenoble D, Annecy E and Nice F.
 */
import { act } from 'react';
import { vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type { ArmouryCallView, ArmouryView, CallSeat } from '@myclash/types/armoury';
import { EVENT_ID, openEventPage, type OpenedPage } from '../archived-page.fixtures';
import EventArmouryPage from './page';

export type Answer = Awaited<ReturnType<typeof apiRequest>>;

export const TID = 'tt-1';
export const ARMOURY = `/api/v1/tournaments/${TID}/armoury`;
export const CALLS = `${ARMOURY}/calls`;
export const CALL = `${CALLS}/c1`;
export const POOLS_READ = `/api/v1/tournaments/${TID}/pools-with-matches`;
export const STOCK = [
  { name: 'Longsword', count: 5 },
  { name: 'Rapier', count: 5 },
  { name: 'Sabre', count: 3 },
];
const TEAM_NAMES = ['Lyon A', 'Dijon B', 'Paris C', 'Grenoble D', 'Annecy E', 'Nice F'];
export const TEAMS = TEAM_NAMES.map((name, at) => ({ id: `team-${at + 1}`, name, size: 3 }));

const bout = (id: string, red: number, blue: number, status = 'scheduled') => ({
  id,
  status,
  red_team_id: `team-${red}`,
  blue_team_id: `team-${blue}`,
  roundCode: `LSW-${id.toUpperCase()}`,
});
export const POOLS = [
  { poolId: 'p1', matches: [bout('m1', 1, 2), bout('m2', 2, 1)] },
  { poolId: 'p2', matches: [bout('m3', 3, 4), bout('m4', 4, 3)] },
  { poolId: 'p3', matches: [bout('m5', 5, 6), bout('m6', 6, 5)] },
];

export const VIEW: ArmouryView = { stock: STOCK, calls: [], teams: TEAMS };

const seat = (team: number, number: number, memberName: string | null): CallSeat => ({
  key: `m1:team-${team}:${number}`,
  matchId: 'm1',
  teamId: `team-${team}`,
  teamName: TEAM_NAMES[team - 1]!,
  number,
  memberName,
  order: (team - 1) * 20 + number,
  initiative: [],
  weapon: null,
});

/** Bout m1: Lyon A (Anna 1, Ben 2, number 3 empty) against Dijon B (Xavier, Yann, Zoé). */
export const SEATS: CallSeat[] = [
  seat(1, 1, 'Anna'),
  seat(1, 2, 'Ben'),
  seat(1, 3, null),
  seat(2, 1, 'Xavier'),
  seat(2, 2, 'Yann'),
  seat(2, 3, 'Zoé'),
];

/** Call c1 over bout m1, `seen` 0, no roll yet. */
export const CALL_VIEW: ArmouryCallView = {
  id: 'c1',
  startedAt: '2026-12-17T10:00:00.000Z',
  closedAt: null,
  seen: 0,
  bouts: [{ matchId: 'm1', redTeamId: 'team-1', blueTeamId: 'team-2', replaced: false }],
  seats: SEATS,
  rolls: [],
  stock: STOCK,
};
export const VIEW_WITH_CALL: ArmouryView = {
  ...VIEW,
  calls: [{ id: 'c1', startedAt: CALL_VIEW.startedAt, closedAt: null, matchIds: ['m1'] }],
};

/** Call c2, newer, over the same Fighters: each holds a Sabre, so its board tells it from c1's. */
export const CALL2 = `${CALLS}/c2`;
export const CALL2_VIEW: ArmouryCallView = {
  ...CALL_VIEW,
  id: 'c2',
  seats: SEATS.map((s) => ({ ...s, initiative: [10 + s.number], weapon: 'Sabre' })),
};
/** Two calls, newest first: Call 2 (c2) shows by default. */
export const VIEW_TWO_CALLS: ArmouryView = {
  ...VIEW,
  calls: [
    { id: 'c2', startedAt: '2026-12-17T11:00:00.000Z', closedAt: null, matchIds: ['m3'] },
    ...VIEW_WITH_CALL.calls,
  ],
};

export const tournamentsRead = (armoury: unknown = STOCK) => [
  {
    id: TID,
    name: 'Team Mixed',
    status: 'draft',
    color: 'red',
    entrant_kind: 'team',
    team_default_size: 3,
    armoury,
  },
];

export const READS: Record<string, unknown> = {
  [`/api/v1/events/${EVENT_ID}`]: { id: EVENT_ID, name: 'Open 2026', status: 'published' },
  [`/api/v1/events/${EVENT_ID}/tournaments`]: tournamentsRead(),
  [ARMOURY]: VIEW,
  [POOLS_READ]: POOLS,
  [`/api/v1/tournaments/${TID}/bracket`]: null,
};

let page: OpenedPage | undefined;
/** Every write the page sent since it opened: method, path and body. */
export const sent: Array<{ method: string; path: string; body: unknown }> = [];

export const refused = (status: number, code: string | null) =>
  ({
    ok: false,
    kind: 'http',
    status,
    detail: 'An English reason the screen must not show.',
    code,
    details: null,
    validationErrors: null,
  }) as Answer;

/** Opens the page; every write answers `answer(method, path)`. */
export async function open(
  reads: Record<string, unknown> = READS,
  answer: (method: string, path: string) => Answer = () => refused(500, null),
  locale: 'en' | 'fr' = 'en',
) {
  page = await openEventPage(<EventArmouryPage />, reads, {}, { locale });
  sent.length = 0;
  const read = vi.mocked(apiRequest).getMockImplementation()!;
  vi.mocked(apiRequest).mockImplementation(async (base, path, init) => {
    if (!init?.method || init.method === 'GET') return read(base, path, init);
    sent.push({ method: init.method, path, body: init.body });
    return answer(init.method, path);
  });
  await page.settle();
}
export const closePage = () => page?.unmount();
export const settle = () => page!.settle();

/** How many times the page read `path`. */
export const readsOf = (path: string) =>
  vi.mocked(apiRequest).mock.calls.filter(([, p, init]) => p === path && !init?.method).length;

export const body = () => document.body;
export const text = () => body().textContent ?? '';
export const testIdText = (testId: string) =>
  body().querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;
export const buttons = (within: ParentNode = body()) => [...within.querySelectorAll('button')];
export async function press(label: string, within: ParentNode = body()) {
  const button = buttons(within).find((b) => b.textContent === label);
  if (!button) throw new Error(`no button "${label}"`);
  await act(async () => button.click());
  await settle();
}
/** The row of the call whose text holds `name` ("Anna (1)"). */
export const rowOf = (name: string) =>
  [...body().querySelectorAll<HTMLElement>('[data-testid="call-row"]')].find((row) =>
    row.textContent?.includes(name),
  )!;

/** Types `text` into a field as a person would: React reads the native value setter. */
export async function typeInto(field: HTMLInputElement | HTMLSelectElement, text: string) {
  const proto = field instanceof HTMLInputElement ? HTMLInputElement : HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(
      new Event(field instanceof HTMLInputElement ? 'input' : 'change', { bubbles: true }),
    );
  });
}

/** "Save" of the form holding the field labelled `label`. */
export const saveIn = (within: ParentNode, label: string) =>
  press(
    'Save',
    [...within.querySelectorAll('form')].find((f) => f.querySelector(`[aria-label="${label}"]`))!,
  );

/** The rows of the call, each as its cells' text. */
export const rows = () =>
  [...body().querySelectorAll('[data-testid="call-row"]')].map((row) =>
    [...row.querySelectorAll('td')].map((cell) => cell.textContent ?? ''),
  );
