import { act, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import {
  EVENT_ID,
  FAILED_READ,
  openEventPage,
  type,
  type OpenedPage,
} from '../../../archived-page.fixtures';
import { button } from '../../[tournamentId]/settings/page.fixtures';
import { Step1Tournament } from './Step1Tournament';

/** "Start from another Tournament" in the wizard's first step (ruling 1886). */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/new',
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

const CREATE = `/api/v1/events/${EVENT_ID}/tournaments`;
const SOURCES = `/api/v1/events/${EVENT_ID}/tournament-sources`;
const row = (name: string, over: object) => ({
  ...{ name, slug: name.toLowerCase(), weapon: name, color: 'red', entrant_count: 40 },
  ...{ entrant_kind: 'individual', team_default_size: null, max_participants: 48 },
  ...{ max_waitlist: 10, penalty_ruleset_id: 'pen-1', ...over },
});
const TEAMS = row('Teams', {
  ...{ entrant_kind: 'team', team_default_size: 3, max_participants: 12, max_waitlist: null },
  penalty_ruleset_id: null,
});
const READS = {
  '/api/v1/weapons?active=true': [{ id: 'w', slug: 'sabre', name: 'Sabre', active: true }],
  [SOURCES]: [
    { id: 't-long', name: 'Longsword', eventId: EVENT_ID, eventName: 'Open 2026' },
    { id: 't-team', name: 'Teams', eventId: 'ev0', eventName: 'Open 2025' },
  ],
  '/api/v1/tournaments/t-long': row('Longsword', {}) as unknown,
  '/api/v1/tournaments/t-team': TEAMS as unknown,
};

let page: OpenedPage;
afterEach(() => page.unmount());

async function open(reads: Record<string, unknown> = READS) {
  page = await openEventPage(
    <Step1Tournament
      eventId={EVENT_ID}
      tournamentId={null}
      onSaved={() => undefined}
      readOnly={false}
    />,
    reads,
    { [`POST ${CREATE}`]: { id: 't-new' } },
  );
}
const select = () => document.querySelector<HTMLSelectElement>('[data-testid="start-from"]')!;
const nameField = () =>
  document.querySelector<HTMLInputElement>('[data-testid="tournament-name"]')!;
const numbers = () =>
  [...document.querySelectorAll<HTMLInputElement>('input[type="number"]')].map((i) => i.value);
async function put(field: HTMLInputElement | HTMLSelectElement, value: string) {
  await act(async () => type(field, value));
  await page.settle();
}
const next = () => button('Next');
async function sent() {
  await act(async () => next().click());
  await page.settle();
  return vi.mocked(apiRequest).mock.calls.find(([, , init]) => init?.method === 'POST')?.[2]?.body;
}

it("offers the club's Tournaments under their Events, this one's first", async () => {
  await open();
  const groups = [...select().querySelectorAll('optgroup')];
  expect(groups.map((g) => [g.label, g.textContent])).toEqual([
    ['Open 2026', 'Longsword'],
    ['Open 2025', 'Teams'],
  ]);
  expect(select().value).toBe('');
});

it('fills the caps, keeps what was typed, and makes the new one from the one picked', async () => {
  await open();
  await put(nameField(), 'Sabre');
  await put(select(), 't-long');

  expect(nameField().value).toBe('Sabre');
  expect(numbers()).toEqual(['48', '10']);
  expect(document.body.textContent).toContain(
    'come from Longsword. So do its card rules. Its venues, fighters, pools and bouts do not.',
  );
  expect(await sent()).toEqual({
    ...{ name: 'Sabre', slug: 'sabre', weapon: 'Sabre', wizardStep: 1 },
    ...{ maxParticipants: 48, maxWaitlist: 10, startFrom: 't-long' },
  });
});

it('sends a cap the organiser cleared, or the old one would come back', async () => {
  await open();
  await put(nameField(), 'Sabre');
  await put(select(), 't-long');
  await put(document.querySelector<HTMLInputElement>('input[type="number"]')!, '');
  expect(await sent()).toMatchObject({ maxParticipants: null, startFrom: 't-long' });
});

it('takes the kind of a team Tournament, and sends none: the source has it', async () => {
  await open();
  await put(nameField(), 'Relay');
  await put(select(), 't-team');
  // It names no card rules: it follows its Event's, and the new one will follow this Event's.
  expect(document.body.textContent).toContain('The card rules are those of this event.');
  const body = await sent();
  expect(body).toMatchObject({ teamDefaultSize: 3, startFrom: 't-team' });
  expect(body).not.toHaveProperty('entrantKind');
});

it('is as it was typed again on "Nothing", after two picks, and then starts from nothing', async () => {
  await open();
  await put(nameField(), 'Sabre');
  await put(document.querySelector<HTMLInputElement>('input[type="number"]')!, '40');
  await put(select(), 't-long');
  await put(select(), 't-team');
  await put(select(), '');
  expect(numbers()).toEqual(['40', '']);
  expect(await sent()).toEqual({
    ...{ name: 'Sabre', slug: 'sabre', weapon: 'Sabre', maxParticipants: 40, wizardStep: 1 },
  });
});

it('holds Next while the pick is read, and keeps the last of two picks', async () => {
  let answer: (value: unknown) => void = () => undefined;
  const slow = new Promise((resolve) => (answer = resolve));
  await open({ ...READS, '/api/v1/tournaments/t-long': () => slow });
  await put(nameField(), 'Relay');
  await put(select(), 't-long');
  expect(next().disabled).toBe(true);

  await put(select(), 't-team');
  await act(async () => answer(row('Longsword', {})));
  await page.settle();
  expect(next().disabled).toBe(false);
  expect(await sent()).toMatchObject({ startFrom: 't-team', maxParticipants: 12 });
});

it('goes back to "Nothing" when the pick cannot be read', async () => {
  await open({ ...READS, '/api/v1/tournaments/t-long': FAILED_READ });
  await put(nameField(), 'Sabre');
  await put(document.querySelector<HTMLInputElement>('input[type="number"]')!, '40');
  await put(select(), 't-long');
  expect(numbers()).toEqual(['40', '']);
  expect(select().value).toBe('');
  expect(document.body.textContent).toContain('Could not read that tournament.');
  expect(await sent()).not.toHaveProperty('startFrom');
});

it('says when the list could not be read, and is not there for a club with none', async () => {
  await open({ ...READS, [SOURCES]: FAILED_READ });
  expect(document.body.textContent).toContain('The tournaments of your club could not be loaded.');
  page.unmount();
  await open({ ...READS, [SOURCES]: [] });
  expect(select()).toBeNull();
});
