import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FORMAT } from '@myclash/types/tournament-format';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type, type OpenedPage } from '../../archived-page.fixtures';
import { TOURNAMENT_READS, TOURNAMENT_ROW, button } from '../[tournamentId]/settings/page.fixtures';
import { control } from '../[tournamentId]/settings/page.rules.fixtures';
import NewTournamentPage from './page';

/**
 * The format cards on the creation wizard's Format step (S3, Task 8; the operator, 2026-12-16:
 * "update the wizard for tournament creation"). Marie picks a card; Next saves its start and ending,
 * then the venues of the phases it uses, then the step. A team Tournament (its kind picked on step
 * 1) opens on its four cards, and "Resume setup" on the stored card.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/new',
  useSearchParams: () => new URLSearchParams('id=t-1&step=2'),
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

const TOURNAMENT = '/api/v1/tournaments/t-1';

let page: OpenedPage;
afterEach(() => page.unmount());

/** The Format step of a Tournament the first step made: no phase yet, `row` over it. */
async function openFormatStep(row: object = {}, locale: 'en' | 'fr' = 'en') {
  page = await openEventPage(
    <NewTournamentPage />,
    {
      ...TOURNAMENT_READS,
      [TOURNAMENT]: { ...TOURNAMENT_ROW, phase_types: [], ...row },
      [`${TOURNAMENT}/pool-rounds`]: [],
    },
    { [`PATCH ${TOURNAMENT}`]: {}, [`PUT ${TOURNAMENT}/phase-venues`]: {} },
    { locale },
  );
}
/** The cards' titles, in order (the legend in EN or FR). */
const cardTitles = () =>
  [
    ...[...document.body.querySelectorAll('legend')]
      .find((l) => l.textContent === 'Pick a format' || l.textContent === 'Choisissez un format')!
      .parentElement!.querySelectorAll(':scope > div > label .font-semibold'),
  ].map((title) => title.textContent);
/** Each save the wizard sent, in order: its method, and its body. */
const saves = () =>
  vi
    .mocked(apiRequest)
    .mock.calls.filter(([, , init]) => init?.method)
    .map(([, , init]) => [init!.method, init!.body]);
const current = () => document.body.querySelector('[aria-current="step"]')?.textContent;
const text = () => document.body.textContent ?? '';

describe('the format cards of the Format step', () => {
  it('a card and Next: its start and ending, then the venues it uses, then the step', async () => {
    await openFormatStep();
    await act(async () => (control('Swiss, then single elimination') as HTMLInputElement).click());
    // Its venue rows: Swiss and the bracket, no Pools.
    expect(text()).not.toContain('Pools venue');
    await act(async () => type(control('Swiss rounds venue'), 'v-2'));
    await act(async () => button('Next').click());
    await page.settle();
    expect(saves()).toEqual([
      ['PATCH', { format: { ...DEFAULT_FORMAT, start: 'swiss' } }],
      // The hidden Pools pick goes back as it was stored.
      ['PUT', { pools: [{ round: 1, venueId: 'v-1' }], swiss: 'v-2', bracket: 'v-1' }],
      ['PATCH', { wizardStep: 2 }],
    ]);
    expect(current()).toBe('3/3Match rules');
  });

  it('a team Tournament (step 1) opens on its four cards, then Custom (ruling 1432)', async () => {
    await openFormatStep({ entrant_kind: 'team' });
    expect(cardTitles()).toEqual([
      'Pools, then single elimination',
      'Pools only',
      'Bracket only',
      'Two pool rounds, then single elimination',
      'Custom',
    ]);
  });

  it('a team Tournament of two pool rounds: a Pools venue per round (ruling 1427)', async () => {
    await openFormatStep({ entrant_kind: 'team' });
    await act(async () =>
      (control('Two pool rounds, then single elimination') as HTMLInputElement).click(),
    );
    expect(text()).toContain('Pools venue, round 2');
  });

  it('"Resume setup" opens on the stored card', async () => {
    await openFormatStep({ format_json: { ...DEFAULT_FORMAT, start: 'swiss' } });
    expect((control('Swiss, then single elimination') as HTMLInputElement).checked).toBe(true);
  });

  it('in French: the cards, Custom and a closed card’s reason', async () => {
    const started = { id: 'b-1', type: 'single_elim', started: true };
    await openFormatStep({ phase_types: ['single_elim'], bracket: started }, 'fr');
    expect(cardTitles()).toContain('Poules, puis élimination simple');
    expect(cardTitles()).toContain('Personnalisé');
    expect(text()).toContain('Un combat du tableau a commencé : le tableau reste tel quel.');
  });
});
