import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import {
  EVENT_ID,
  EVENTS_READ,
  FAILED_READ,
  openEventPage,
  refused,
  type,
  type OpenedPage,
} from '../../../archived-page.fixtures';
import { button } from '../../[tournamentId]/settings/page.fixtures';
import { control } from '../../[tournamentId]/settings/page.rules.fixtures';
import { Step1Tournament } from './Step1Tournament';

/**
 * Step 1 of the wizard: what makes the Tournament itself, on the fields of the settings Tournament
 * tab. Its create sends no ruleset, no penalty list and no forfeit rule (decisions 20, 21). A team
 * Tournament has no waitlist, so the step hides it and does not send it. A resumed draft keeps its
 * kind, and once it holds an entrant the choice is closed, with the reason, and not sent.
 */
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

const DRAFT = '/api/v1/tournaments/t1';
const CREATE = `/api/v1/events/${EVENT_ID}/tournaments`;
/** A resumed team draft with no entrant yet. */
const TEAM_DRAFT = {
  name: 'Team Longsword',
  slug: 'team-longsword',
  weapon: null,
  color: 'teal',
  max_participants: 8,
  max_waitlist: null,
  entrant_kind: 'team',
  team_default_size: 4,
  entrant_count: 0,
};

let page: OpenedPage;
afterEach(() => page.unmount());
const saved = vi.fn();

async function openStep(
  tournamentId: string | null,
  { draft = TEAM_DRAFT as unknown, answer = { id: 't1' } as unknown, locale = 'en' as const } = {},
) {
  saved.mockClear();
  page = await openEventPage(
    <Step1Tournament
      eventId={EVENT_ID}
      tournamentId={tournamentId}
      onSaved={saved}
      readOnly={false}
    />,
    {
      '/api/v1/weapons?active=true': [
        { id: 'w-1', slug: 'longsword', name: 'Longsword', active: true },
        { id: 'w-2', slug: 'sabre', name: 'Sabre', active: true },
      ],
      [DRAFT]: draft,
    },
    { [`POST ${CREATE}`]: answer, [`PATCH ${DRAFT}`]: answer },
    { locale },
  );
}

const q = <T extends Element>(selector: string) => document.body.querySelector<T>(selector);
const radio = (kind: string) => q<HTMLInputElement>(`input[name="entrant-kind"][value="${kind}"]`)!;
const input = (label: string) => q<HTMLInputElement>(`input[aria-label="${label}"]`);
const blindLineUp = () => q<HTMLInputElement>('[data-testid="blind-line-up"]');
const name = () => q<HTMLInputElement>('[data-testid="tournament-name"]')!;
const nextButton = () => q<HTMLButtonElement>('[data-testid="tournament-create"]')!;
const fill = (field: HTMLInputElement | HTMLSelectElement, value: string) =>
  act(async () => type(field, value));
const pick = (kind: string) => act(async () => radio(kind).click());
async function next() {
  await act(async () => nextButton().click());
  await page.settle();
}
/** The step's own save, as the wire carries it: an undefined field is not sent. */
const sent = () => {
  const calls = vi.mocked(apiRequest).mock.calls.filter(([, , init]) => init?.method);
  expect(calls).toHaveLength(1);
  const [, path, init] = calls[0]!;
  return { method: init!.method, path, body: JSON.parse(JSON.stringify(init!.body)) as object };
};
/** How many times the Event list was read: the menu's Teams entry follows it. */
const eventListReads = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith(EVENTS_READ)).length;

describe('a new Tournament', () => {
  it('sends its fields and its step, with no ruleset, penalty list or forfeit rule', async () => {
    await openStep(null);
    const before = eventListReads();
    await fill(name(), 'Open Sabre');
    expect(control('URL slug').value).toBe('open-sabre');
    expect(control('Weapon').value).toBe('Sabre');
    await fill(q<HTMLSelectElement>('select[aria-label="Tournament color"]')!, 'teal');
    await fill(input('Max participants')!, '16');
    await fill(input('Max waitlist')!, '5');
    expect(document.body.textContent).not.toContain('Ruleset');
    expect(document.body.textContent).not.toContain('Penalty ruleset');
    await next();

    expect(sent()).toEqual({
      method: 'POST',
      path: CREATE,
      body: {
        name: 'Open Sabre',
        slug: 'open-sabre',
        weapon: 'Sabre',
        color: 'teal',
        maxParticipants: 16,
        maxWaitlist: 5,
        wizardStep: 1,
      },
    });
    expect(saved).toHaveBeenCalledWith('t1');
    expect(eventListReads()).toBe(before + 1);
  });

  it('of teams sends its kind, size and blind line-up, and no waitlist', async () => {
    await openStep(null);
    await fill(name(), 'Team Open');
    // Typed while individual, then hidden by the switch: not sent.
    await fill(input('Max waitlist')!, '5');
    await pick('team');
    expect(input('Max waitlist')).toBeNull();
    await fill(q<HTMLInputElement>('[data-testid="team-default-size"]')!, '3');
    await fill(input('Max teams')!, '8');
    expect(blindLineUp()!.checked).toBe(false);
    await act(async () => blindLineUp()!.click());
    await next();

    expect(sent().body).toEqual({
      name: 'Team Open',
      slug: 'team-open',
      maxParticipants: 8,
      entrantKind: 'team',
      teamDefaultSize: 3,
      blindLineUp: true,
      wizardStep: 1,
    });
  });

  it('switched back to individual sends no team field, even one ticked before', async () => {
    await openStep(null);
    await fill(name(), 'Open');
    await pick('team');
    await act(async () => blindLineUp()!.click());
    await pick('individual');
    expect(blindLineUp()).toBeNull();
    await next();
    expect(sent().body).toEqual({ name: 'Open', slug: 'open', wizardStep: 1 });
  });

  it('waits for a name', async () => {
    await openStep(null);
    expect(nextButton().disabled).toBe(true);
    await fill(name(), '   ');
    expect(nextButton().disabled).toBe(true);
    await fill(name(), 'Open');
    expect(nextButton().disabled).toBe(false);
  });

  it('refused says why and goes nowhere', async () => {
    await openStep(null, {
      answer: refused({
        ok: false,
        kind: 'http',
        status: 409,
        detail: 'Tournament slug "open" already exists in this event',
        code: 'CONFLICT',
        details: null,
        validationErrors: null,
      } as never),
    });
    await fill(name(), 'Open');
    await next();
    expect(document.body.textContent).toContain('already exists in this event');
    expect(saved).not.toHaveBeenCalled();
  });
});

describe('a resumed draft', () => {
  it('shows its row and saves it: the kind unsent, a cleared field null', async () => {
    await openStep('t1');
    expect(radio('team').checked).toBe(true);
    expect(radio('team').disabled).toBe(false);
    expect(input('Max teams')!.value).toBe('8');
    expect(control('URL slug').disabled).toBe(true);
    // Its name no longer fills the weapon or the link name.
    await fill(name(), 'Team Sabre');
    await next();

    expect(sent()).toEqual({
      method: 'PATCH',
      path: DRAFT,
      body: {
        name: 'Team Sabre',
        weapon: null,
        color: 'teal',
        maxParticipants: 8,
        teamDefaultSize: 4,
        blindLineUp: false,
      },
    });
    expect(saved).toHaveBeenCalledWith('t1');
  });

  it('switched back to individual sends that kind, and its waitlist', async () => {
    await openStep('t1');
    await pick('individual');
    await fill(input('Max waitlist')!, '2');
    await next();
    expect(sent().body).toMatchObject({ entrantKind: 'individual', maxWaitlist: 2 });
    expect(sent().body).not.toHaveProperty('teamDefaultSize');
  });

  it('that holds entrants closes the choice, says why, and sends no kind', async () => {
    await openStep('t1', { draft: { ...TEAM_DRAFT, entrant_count: 2 } });
    expect(radio('team').disabled).toBe(true);
    expect(radio('individual').disabled).toBe(true);
    expect(document.body.textContent).toContain(
      'This tournament already has entrants, so its kind cannot change.',
    );
    await next();
    expect(sent().body).not.toHaveProperty('entrantKind');
    expect(sent().body).toHaveProperty('teamDefaultSize', 4);
  });

  // The old step showed an empty form here, and a name typed in it cleared every other field.
  it('that cannot be read shows no form, with a Retry', async () => {
    let failing = true;
    await openStep('t1', { draft: () => (failing ? FAILED_READ : TEAM_DRAFT) });
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not load this tournament.',
    );
    expect(name()).toBeNull();
    expect(nextButton().disabled).toBe(true);

    failing = false;
    await act(async () => button('Retry').click());
    await page.settle();
    expect(name().value).toBe('Team Longsword');
  });

  it.each([
    ['entrant_kind_settled', 'This tournament has entrants now, so its kind cannot change.'],
    [
      'kind_locked_by_phase',
      'Delete the Pools and the bracket first: a tournament keeps its kind once it has Pools or a bracket.',
    ],
    ['league_link_blocks_team', 'Remove the League link first: League points belong to persons.'],
  ])('refused for %s says what to do', async (reason, words) => {
    await openStep('t1', {
      answer: refused({
        ok: false,
        kind: 'http',
        status: 409,
        detail: 'An English sentence from the API.',
        code: 'CONFLICT',
        details: { reason },
        validationErrors: null,
      } as never),
    });
    const before = eventListReads();
    await pick('individual');
    await next();
    expect(document.body.textContent).toContain(words);
    expect(document.body.textContent).not.toContain('Update failed');
    expect(saved).not.toHaveBeenCalled();
    expect(eventListReads()).toBe(before);
  });
});
