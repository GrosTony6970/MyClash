import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import type * as Ui from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import BracketPage from './page';
import { BRACKET } from './page.team.fixtures';

/**
 * A forfeit whose settle fails is answered with an error, and a second press repairs it (ruling
 * 1212). The organiser forfeits a bout from the bracket page; the live channel says the bout is
 * completed before the error comes. The error stays, and so does the section that presses again: the
 * two used to go with the bout, and the disqualification was lost in silence.
 */

const captured = vi.hoisted(() => ({
  openSlot: null as ((slotId: string) => void) | null,
  onEvent: null as ((payload: { new: unknown }) => void) | null,
  poll: null as (() => void) | null,
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  useSearchParams: () => new URLSearchParams('tournamentId=t1'),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/components/organizer-event-context', () => ({
  useOrganizerSelectedEvent: () => ({ events: [{ id: 'ev1', status: 'running' }] }),
}));
vi.mock('@/lib/supabase-browser', () => ({
  useRealtimeWithFallback: (opts: {
    onEvent: (payload: { new: unknown }) => void;
    onFallbackPoll: () => void;
  }) => {
    captured.onEvent = opts.onEvent;
    captured.poll = opts.onFallbackPoll;
  },
}));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  BracketView: (props: { onOverrideSlot: (slotId: string) => void }) => {
    captured.openSlot = props.onOverrideSlot;
    return null;
  },
  MedalPodium: () => null,
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const fighter = (id: string, name: string) => ({
  sideId: id,
  kind: 'registration' as const,
  registrationId: id,
  teamId: null,
  name,
  clubAbbrev: null,
  colour: null,
});
const slotOf = (red: ReturnType<typeof fighter>) => {
  const marc = fighter('reg-marc', 'Marc');
  return {
    ...BRACKET.slots[0]!,
    redFighterName: red.name,
    blueFighterName: marc.name,
    redRegistrationId: red.registrationId,
    blueRegistrationId: marc.registrationId,
    redSideId: red.sideId,
    blueSideId: marc.sideId,
    red,
    blue: marc,
  };
};
const bracketOf = (red: ReturnType<typeof fighter>) => ({ ...BRACKET, slots: [slotOf(red)] });
const PAUL = fighter('reg-paul', 'Paul');
const COMPLETED = {
  new: { id: 'm1', bracket_slot_id: 's1', status: 'completed', winner_registration_id: 'reg-marc' },
};

const FAULT = {
  ok: false,
  kind: 'http',
  status: 500,
  detail: null,
  code: null,
  details: null,
  validationErrors: null,
};
const NETWORK = { ok: false, kind: 'network' };
const CLOSED = { ...FAULT, status: 400, detail: 'Match is already closed' };
const DONE = { ok: true, data: {} };

let bodies: unknown[];
let saved: unknown;

/** The server: the bracket, and the answers of the forfeit, in order; `before` runs before each. */
function serve(answers: unknown[], before: () => void = () => {}) {
  bodies = [];
  saved = bracketOf(PAUL);
  vi.mocked(apiRequest).mockImplementation(
    async (_base: string, path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/api/v1/matches/m1/forfeit') {
        bodies.push(init?.body);
        before();
        return answers.shift() as never;
      }
      const reads: Record<string, unknown> = {
        '/api/v1/events/ev1/tournaments': [{ id: 't1', name: 'Longsword' }],
        '/api/v1/tournaments/t1': { weapon: 'longsword' },
        '/api/v1/tournaments/t1/bracket': saved,
        '/api/v1/tournaments/t1/registrations': [],
        '/api/v1/events/ev1/lices': [],
        '/api/v1/events/ev1/referee-skills': [],
        '/api/v1/events/ev1/referee-assignment-board': null,
      };
      if (!(path in reads)) throw new Error(`unexpected request ${path}`);
      return { ok: true, data: reads[path] } as never;
    },
  );
}

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const buttonNamed = (label: string) =>
  [...document.body.querySelectorAll('button')].find((button) =>
    button.textContent?.trim().startsWith(label),
  );
async function tap(label: string) {
  const button = buttonNamed(label);
  expect(button, `no button named ${label}`).toBeDefined();
  await act(async () => button!.click());
  await settle();
}
async function openBout(locale: 'en' | 'fr' = 'en') {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <ToastProvider>
          <BracketPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  await settle();
  await openSlot();
}
async function openSlot() {
  await act(async () => captured.openSlot!('s1'));
  await settle();
}
async function forfeitRed() {
  await tap('Fighter 1 forfeits');
  await tap('Record forfeit');
}
const page = () => document.body.textContent ?? '';
const PRESS_AGAIN = 'The forfeit may be only half recorded. Press again to finish it.';
const PAUL_FORFEITS = { forfeitingRegistrationId: 'reg-paul', reason: 'voluntary' };

describe('a forfeit the server answered with a fault, from the bracket page', () => {
  it.each([
    ['a server error', FAULT],
    ['no answer', NETWORK],
  ])(
    '%s, the bout completed meanwhile: the error stays, and so does the section',
    async (_, fault) => {
      serve([fault, DONE], () => captured.onEvent!(COMPLETED));
      await openBout();

      await forfeitRed();

      expect(page()).toContain(PRESS_AGAIN);
      expect(buttonNamed('Record forfeit')).toBeDefined();

      // Pressed again: done, so the dialog closes and the error with it.
      await tap('Record forfeit');

      expect(bodies).toEqual([PAUL_FORFEITS, PAUL_FORFEITS]);
      expect(page()).not.toContain(PRESS_AGAIN);
      expect(buttonNamed('Record forfeit')).toBeUndefined();
    },
  );

  it('a reserve has the place by the second press: it still names the Fighter who forfeits', async () => {
    serve([FAULT, DONE]);
    await openBout();
    await forfeitRed();

    saved = bracketOf(fighter('reg-chloe', 'Chloé'));
    await act(async () => captured.poll!());
    await settle();

    expect(buttonNamed('Fighter 1 forfeits')!.textContent).toContain('Paul');
    await tap('Record forfeit');

    expect(bodies).toEqual([PAUL_FORFEITS, PAUL_FORFEITS]);
  });

  it('the other side, chosen after the fault, is the one that forfeits', async () => {
    serve([FAULT, DONE]);
    await openBout();
    await forfeitRed();

    await tap('Fighter 2 forfeits');
    await tap('Record forfeit');

    expect(bodies[1]).toEqual({ forfeitingRegistrationId: 'reg-marc', reason: 'voluntary' });
  });

  it('the second press is refused, nothing left to repair: the refusal is shown, the section goes', async () => {
    serve([FAULT, CLOSED], () => captured.onEvent!(COMPLETED));
    await openBout();
    await forfeitRed();

    await tap('Record forfeit');

    expect(page()).toContain('Match is already closed');
    expect(page()).not.toContain(PRESS_AGAIN);
    expect(buttonNamed('Record forfeit')).toBeUndefined();
  });

  it('a refusal over a bout completed meanwhile is shown, with no section to press again', async () => {
    serve([CLOSED], () => captured.onEvent!(COMPLETED));
    await openBout();

    await forfeitRed();

    expect(page()).toContain('Match is already closed');
    expect(page()).not.toContain(PRESS_AGAIN);
    expect(buttonNamed('Record forfeit')).toBeUndefined();
  });

  it('closed by the organiser, the error is gone when the bout is opened again', async () => {
    serve([FAULT], () => captured.onEvent!(COMPLETED));
    await openBout();
    await forfeitRed();

    await tap('Cancel');
    await openSlot();

    expect(page()).not.toContain(PRESS_AGAIN);
    expect(buttonNamed('Record forfeit')).toBeUndefined();
  });

  it('says it in French', async () => {
    serve([FAULT], () => captured.onEvent!(COMPLETED));
    await openBout('fr');

    await tap('Forfait du combattant 1');
    await tap('Enregistrer un forfait');

    expect(page()).toContain('Appuyez de nouveau pour terminer.');
  });
});
