import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import PoolsPage from './page';
import { poolsRead } from './pools-read.fixtures';

/**
 * "Regenerate" on Pools that hold fought bouts (ruling 280).
 *
 * The server refuses a forced regeneration over fought bouts until the discard
 * is said. The page read every 409 as "Pools already exist" and showed its
 * confirm again, for ever: the owner could not go on, and was told nothing.
 *
 * Now the first confirm is followed by a second one that names the count of
 * fought bouts. Yes sends the discard. An admin who is not the owner is then
 * told so, in the reader's language.
 *
 * A Generate that met another write of the Tournament changed nothing (ruling 1083): it is said, forced
 * or not, never "overwrite the Pools?".
 */

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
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
vi.mock('./_tabs/MatchesTab', () => ({ MatchesTab: () => null }));
vi.mock('./_tabs/StandingsTab', () => ({ StandingsTab: () => null }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const GENERATE = '/api/v1/tournaments/t1/generate-pools';
const refused = (status: number, code: string, details: Record<string, unknown> | null = null) => ({
  ok: false,
  kind: 'http',
  status,
  detail: 'An English sentence from the API.',
  code,
  details,
  validationErrors: null,
});
const EXISTS = refused(409, 'pool_phase_exists');
const FOUGHT = refused(409, 'scored_bouts_would_be_discarded', { scoredMatches: 2 });
const MEANWHILE = refused(409, 'pools_changed_meanwhile');
const NOT_THE_OWNER = refused(403, 'discard_requires_owner');

/** Each generate call, as the page sent it. */
let sent: Array<{ path: string; body: unknown }>;
/** How many times the page read the Pools. */
let poolReads: number;

/**
 * Answers the page's reads; the generate calls are answered from `answers`, in order. The Pools read
 * answer `poolsAfter` once a generate call was sent.
 */
function serve(answers: unknown[], poolsAfter: unknown = poolsRead('phase-1')) {
  const pools = poolsRead('phase-1');
  sent = [];
  poolReads = 0;
  vi.mocked(apiRequest).mockImplementation(
    async (_base: string, path: string, init?: { body?: unknown }) => {
      // The instructors nobody can check (rule 8), on the bouts tab.
      if (path.endsWith('/referee-crew-conflicts')) {
        return { ok: true, data: { uncheckedInstructors: [] } } as never;
      }
      if (path === '/api/v1/events/ev1/tournaments') {
        return { ok: true, data: [{ id: 't1', name: 'Longsword' }] };
      }
      if (path === '/api/v1/tournaments/t1/pools') {
        poolReads += 1;
        return { ok: true, data: sent.length === 0 ? pools : poolsAfter };
      }
      if (path === '/api/v1/tournaments/t1/unassigned-fighters') return { ok: true, data: [] };
      if (path === '/api/v1/tournaments/t1/conflict-check') {
        return { ok: true, data: { conflicts: [] } };
      }
      if (path.startsWith(GENERATE)) {
        sent.push({ path, body: init?.body });
        const answer = answers.shift();
        if (answer) return answer as never;
      }
      throw new Error(`unexpected request ${path}`);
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

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  // A generation that lands opens the matches tab by the hash, and the hash outlives a test.
  window.location.hash = '';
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
          <PoolsPage />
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

const FOUGHT_SENTENCE =
  '2 bouts of these pools have already been fought. Their results and their exchanges go with them.';
const OVERWRITE = 'Existing pools and all their matches will be deleted.';
const page = () => document.body.textContent ?? '';

describe('Pools page: regenerate over fought bouts (ruling 280)', () => {
  it('a second confirm names the count, and yes sends the discard', async () => {
    serve([EXISTS, FOUGHT, { ok: true, data: {} }]);
    await openPage();

    await tap('Generate empty pools');
    expect(page()).toContain('numbers of t1 phase-1');
    await tap('Yes, regenerate');
    expect(page()).toContain(FOUGHT_SENTENCE);

    await tap('Yes, regenerate');

    expect(sent.map((call) => call.path)).toEqual([
      GENERATE,
      `${GENERATE}?force=true`,
      `${GENERATE}?force=true`,
    ]);
    expect(
      sent.map((call) => (call.body as Record<string, unknown>)['discardScoredResults']),
    ).toEqual([undefined, undefined, 2]);
    expect(page()).not.toContain(FOUGHT_SENTENCE);
  });

  // Ruling 288: her yes named 2; a third bout started while she read.
  it('one more bout started while she read: the confirm comes back with the new count', async () => {
    serve([EXISTS, FOUGHT, refused(409, 'scored_bouts_would_be_discarded', { scoredMatches: 3 })]);
    await openPage();

    await tap('Generate empty pools');
    await tap('Yes, regenerate');
    await tap('Yes, regenerate');

    expect(page()).toContain(
      '3 bouts of these pools have already been fought. Their results and their exchanges go with them.',
    );
    expect(page()).not.toContain(FOUGHT_SENTENCE);
  });

  // Her yes named 2; both were reset before the write, which counts again and finds none.
  it('none is fought any more: the plain question comes back, never "0 bouts"', async () => {
    const NONE = refused(409, 'scored_bouts_would_be_discarded', { scoredMatches: 0 });
    serve([EXISTS, FOUGHT, NONE, { ok: true, data: {} }]);
    await openPage();

    await tap('Generate empty pools');
    await tap('Yes, regenerate');
    await tap('Yes, regenerate');

    expect(page()).toContain(OVERWRITE);
    expect(page()).not.toContain('bouts of these pools have already been fought');

    await tap('Yes, regenerate');

    expect(sent.at(-1)?.path).toBe(`${GENERATE}?force=true`);
    expect(sent.at(-1)?.body).not.toHaveProperty('discardScoredResults');
    expect(sent).toHaveLength(4);
    expect(page()).not.toContain(OVERWRITE);
  });

  it('an admin who is not the owner is told so, and no confirm comes back', async () => {
    serve([EXISTS, FOUGHT, NOT_THE_OWNER]);
    await openPage();

    await tap('Generate empty pools');
    await tap('Yes, regenerate');
    await tap('Yes, regenerate');

    expect(page()).toContain(
      'Only the owner of the organisation can delete bouts that have been fought.',
    );
    expect(page()).not.toContain(FOUGHT_SENTENCE);
    expect(sent).toHaveLength(3);
  });

  // The dead loop: every 409 of a forced call opened the first confirm again.
  it('another refusal of a forced call is said, not asked again', async () => {
    serve([EXISTS, refused(409, 'CONFLICT')]);
    await openPage();

    await tap('Generate empty pools');
    await tap('Yes, regenerate');

    expect(page()).toContain('An English sentence from the API.');
    expect(page()).not.toContain('Existing pools and all their matches will be deleted.');
  });

  // Pools exist by their code alone: a 409 nobody names is no "overwrite them?".
  it.each([
    ['Pools that exist', EXISTS, true],
    ['a 409 with no code of its own', refused(409, 'CONFLICT'), false],
  ])('a first press that meets %s', async (_what, answer, asked) => {
    serve([answer]);
    await openPage();

    await tap('Generate empty pools');

    expect(page().includes(OVERWRITE)).toBe(asked);
    expect(page().includes('An English sentence from the API.')).toBe(!asked);
  });

  // The stored format was damaged after the page read it: there may be no Pools to overwrite.
  it.each([
    [
      'en',
      'Generate empty pools',
      OVERWRITE,
      "This tournament's format cannot be read. Repair it on its Format tab.",
    ],
    [
      'fr',
      'Générer des poules vides',
      'Les poules existantes et tous leurs matchs seront supprimés',
      'Le format de ce tournoi est illisible. Réparez-le dans son onglet Format.',
    ],
  ] as const)('a format that cannot be read is said (%s)', async (locale, press, ask, words) => {
    serve([refused(409, 'format_damaged')]);
    await openPage(locale);

    await tap(press);

    expect(page()).toContain(words);
    expect(page()).not.toContain(ask);
    expect(page()).not.toContain('An English sentence from the API.');
  });

  // Both presses: an unforced 409 was read as "Pools exist", and offered to overwrite them.
  it.each([
    ['a first press', [MEANWHILE], 1],
    ['a forced one', [EXISTS, MEANWHILE], 2],
  ])('%s that met another write is said, and the Pools are read again', async (_w, answers, n) => {
    serve(answers);
    await openPage();
    const before = poolReads;

    await tap('Generate empty pools');
    if (n === 2) await tap('Yes, regenerate');

    expect(page()).toContain(
      'Somebody else was changing this tournament at that moment. Nothing was changed. Look at the pools, then press again.',
    );
    expect(page()).not.toContain('Existing pools and all their matches will be deleted.');
    expect(page()).not.toContain('An English sentence from the API.');
    expect(sent).toHaveLength(n);
    // Once after each refusal, the one that is asked included.
    expect(poolReads).toBe(before + n);
  });

  it('a later round drawn meanwhile is said too, never "overwrite them?"', async () => {
    serve([refused(409, 'later_round_drawn')]);
    await openPage();

    await tap('Generate empty pools');

    expect(page()).toContain('A later round is drawn: this round can no longer change.');
    expect(page()).not.toContain('Existing pools and all their matches will be deleted.');
  });

  // The write landed and its answer was lost (ruling 1088): she read "failed" over the old Pools.
  it('a fault after the write: "failed" is said, and the new Pools are shown under it', async () => {
    const drawn = poolsRead('phase-2', [{ id: 'p9', name: 'Pool 9', members: [] }]);
    serve([refused(500, 'INTERNAL')], drawn);
    await openPage();
    expect(page()).not.toContain('Pool 9');

    await tap('Generate empty pools');

    expect(page()).toContain('Pool generation failed');
    expect(page()).toContain('Pool 9');
  });

  it('it is said in French', async () => {
    serve([MEANWHILE]);
    await openPage('fr');

    await tap('Générer des poules vides');

    expect(page()).toContain(
      "Quelqu'un d'autre modifiait ce tournoi au même moment. Rien n'a été modifié. Regardez les poules, puis réessayez.",
    );
  });

  it('cancel on the second confirm sends nothing more', async () => {
    serve([EXISTS, FOUGHT]);
    await openPage();

    await tap('Generate empty pools');
    await tap('Yes, regenerate');
    await tap('Cancel');

    expect(sent).toHaveLength(2);
    expect(page()).not.toContain(FOUGHT_SENTENCE);
  });
});
