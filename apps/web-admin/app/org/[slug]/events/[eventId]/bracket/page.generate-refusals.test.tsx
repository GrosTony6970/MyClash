import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import BracketPage from './page';

/**
 * Each refusal of Generate Bracket is said for what it is (ruling 1087). The page read every 409 of a
 * first press as "a bracket exists, overwrite it?": a stored format that cannot be read asked Marie to
 * overwrite a bracket that was not there. Now it asks on `bracket_exists` alone. It says that somebody
 * else was changing the Tournament, in English or in French, on a first press and on a forced one.
 *
 * And it reads the bracket again after every refusal and every fault. The write can land and its answer be
 * lost: Marie reads "failed", and sees the new bracket under it.
 */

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
vi.mock('@/components/WhatGoes', () => ({
  WhatGoes: (of: { tournamentId: string; phaseId?: string | null }) =>
    `numbers of ${of.tournamentId} ${of.phaseId}`,
}));
vi.mock('@/components/organizer-event-context', () => ({
  useOrganizerSelectedEvent: () => ({ events: [{ id: 'ev1', status: 'running' }] }),
}));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

/** A bracket of one bout, Ada against Grace. */
const BRACKET = {
  phaseId: 'ph1',
  phaseType: 'single_elim',
  bracketSize: 2,
  fighterCount: 2,
  byeCount: 0,
  rounds: 1,
  totalSlots: 1,
  slots: [
    {
      id: 's1',
      round: 1,
      position: 1,
      redFighterName: 'Ada',
      blueFighterName: 'Grace',
      redScore: null,
      blueScore: null,
      status: 'scheduled',
      matchId: 'm1',
    },
  ],
};

const API_SENTENCE = 'An English sentence from the API.';
const refused = (status: number, code: string, details: Record<string, unknown> | null = null) => ({
  ok: false,
  kind: 'http',
  status,
  detail: API_SENTENCE,
  code,
  details,
  validationErrors: null,
});
const GENERATE = '/api/v1/tournaments/t1/generate-bracket';
const READS: Readonly<Record<string, unknown>> = {
  '/api/v1/events/ev1/tournaments': [{ id: 't1', name: 'Longsword' }],
  '/api/v1/tournaments/t1': { weapon: 'longsword' },
  '/api/v1/tournaments/t1/bracket-entrants': { entrantsIn: 2 },
  '/api/v1/tournaments/t1/registrations': [],
  '/api/v1/events/ev1/lices': [],
  '/api/v1/events/ev1/referee-skills': [],
  '/api/v1/events/ev1/referee-assignment-board': null,
};

/** The generations the page sent: forced or not, and the discard they said. */
let sent: Array<{ force: boolean; discard: unknown }>;

/**
 * The bracket read answers `before` until the first generation is answered, then `after`; each
 * generation takes the next of `answers`.
 */
function serve(before: unknown, after: unknown, answers: unknown[]) {
  sent = [];
  vi.mocked(apiRequest).mockImplementation((async (
    _base: string,
    path: string,
    init?: { body?: unknown },
  ) => {
    if (path === '/api/v1/tournaments/t1/bracket') {
      return { ok: true, data: sent.length === 0 ? before : after };
    }
    if (path in READS) return { ok: true, data: READS[path] };
    if (path.startsWith(GENERATE)) {
      const body = init?.body as Record<string, unknown> | undefined;
      sent.push({ force: path.endsWith('?force=true'), discard: body?.['discardScoredResults'] });
      const answer = await answers.shift();
      if (answer) return answer;
    }
    throw new Error(`unexpected request ${path}`);
  }) as never);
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

async function openPage(locale: 'en' | 'fr' = 'en') {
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
}

/** Clicks the LAST button with this label: a modal's button sits after the page's own. */
async function tap(label: string) {
  const button = [...document.body.querySelectorAll('button')]
    .filter((candidate) => candidate.textContent?.trim() === label)
    .at(-1);
  expect(button, `no button named ${label}`).toBeDefined();
  await act(async () => button!.click());
  await settle();
}

const page = () => document.body.textContent ?? '';
const ASKS = 'Regenerate bracket?';
const CHANGED = {
  en: 'Somebody else was changing this tournament at that moment. Nothing was changed. Look at the bracket, then press again.',
  fr: "Quelqu'un d'autre modifiait ce tournoi au même moment. Rien n'a été modifié. Regardez le tableau, puis réessayez.",
};

describe('Bracket page: what each refusal of a generation says (ruling 1087)', () => {
  it('a first press while a bracket stands: asks to overwrite it, and yes forces', async () => {
    serve(null, BRACKET, [refused(409, 'bracket_exists'), { ok: true, data: BRACKET }]);
    await openPage();

    await tap('Generate bracket');
    expect(page()).toContain(ASKS);
    expect(page()).not.toContain(API_SENTENCE);
    await tap('Yes, regenerate');

    expect(sent.map((call) => call.force)).toEqual([false, true]);
    expect(page()).not.toContain(ASKS);
  });

  it.each([
    ['en', 'Generate bracket'],
    ['fr', 'Générer le tableau'],
  ] as const)(
    'a first press that met another write: said (%s), never asked',
    async (locale, press) => {
      serve(null, BRACKET, [refused(409, 'bracket_changed_meanwhile')]);
      await openPage(locale);

      await tap(press);

      expect(page()).toContain(CHANGED[locale]);
      expect(page()).not.toContain(API_SENTENCE);
      expect(sent).toHaveLength(1);
      // The bracket of the other organiser, under the words.
      expect(page()).toContain('Grace');
    },
  );

  it('a forced press that met another write: said, and the other bracket is shown', async () => {
    const theirs = { ...BRACKET, slots: [{ ...BRACKET.slots[0], redFighterName: 'Hedy' }] };
    serve(BRACKET, theirs, [refused(409, 'bracket_changed_meanwhile')]);
    await openPage();

    await tap('Regenerate bracket');
    await tap('Yes, regenerate');

    expect(page()).toContain(CHANGED.en);
    expect(page()).not.toContain(ASKS);
    expect(page()).toContain('Hedy');
  });

  it('a stored format that cannot be read: said, and no overwrite of a bracket that is not there', async () => {
    serve(null, null, [refused(409, 'format_damaged')]);
    await openPage();

    await tap('Generate bracket');

    expect(page()).toContain(
      "This tournament's format cannot be read. Repair it on its Format tab.",
    );
    expect(page()).not.toContain(ASKS);
  });

  it('another 409 of a first press is said, never read as "it exists"', async () => {
    serve(null, null, [refused(409, 'CONFLICT')]);
    await openPage();

    await tap('Generate bracket');

    expect(page()).toContain(API_SENTENCE);
    expect(page()).not.toContain(ASKS);
  });

  it('the bouts her yes named were reset meanwhile: the plain question again, never "0 bouts"', async () => {
    const counted = (scoredMatches: number) =>
      refused(409, 'scored_bouts_would_be_discarded', { scoredMatches });
    serve(BRACKET, BRACKET, [counted(1), counted(0), { ok: true, data: BRACKET }]);
    await openPage();

    await tap('Regenerate bracket');
    await tap('Yes, regenerate');
    await tap('Yes, regenerate');

    expect(page()).toContain(ASKS);
    expect(page()).not.toContain('Delete fought bouts?');
    await tap('Yes, regenerate');
    expect(sent.map((call) => call.discard)).toEqual([undefined, 1, undefined]);
  });

  // The API can wait 18 seconds for a lost answer (ruling 1088): the button only went grey.
  it('"Regenerate" says that it works while it waits, then its own words again', async () => {
    let land!: (answer: unknown) => void;
    const waiting = new Promise((resolve) => (land = resolve));
    serve(BRACKET, BRACKET, [waiting]);
    await openPage();

    await tap('Regenerate bracket');
    await tap('Yes, regenerate');
    expect(page()).toContain('Generating…');
    expect(page()).not.toContain('Regenerate bracket');

    await act(async () => land({ ok: true, data: BRACKET }));
    await settle();
    expect(page()).toContain('Regenerate bracket');
    expect(page()).not.toContain('Generating…');
  });

  it('a fault after the write: "failed" is said, and the new bracket is shown under it', async () => {
    serve(null, BRACKET, [refused(500, 'INTERNAL')]);
    await openPage();
    expect(page()).not.toContain('Grace');

    await tap('Generate bracket');

    expect(page()).toContain('Generation failed');
    expect(page()).toContain('Grace');
  });
});
