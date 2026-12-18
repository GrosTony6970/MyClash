import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FORMAT } from '@myclash/types/tournament-format';
import * as ApiClient from '@myclash/api-client';
import { EVENTS_READ, FAILED_READ, type } from '../../../archived-page.fixtures';
import { isClosed, POOL_ROUND_ONE } from './page.fixtures';
import { control, openTab, TOURNAMENT, type OpenedTab } from './page.rules.fixtures';

/**
 * The format cards on the Format tab (S3, Task 8; spec "The screens"). Marie sees six cards, each
 * with its drawing, then Custom; a team Tournament sees three. A card a phase of the Tournament
 * rules out stays shown, closed, with its reason (decision 19). A bracket no bout of which has
 * started may still go: the Save asks, deletes it, then saves the format (ruling 66).
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1', tournamentId: 't-1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/t-1/settings',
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

let opened: OpenedTab;
afterEach(() => opened.page.unmount());

const ROUNDS = `${TOURNAMENT}/pool-rounds`;
const BRACKET = '/api/v1/phases/b-1';
/** A Tournament with no phase yet: every card open. */
const NO_PHASES = { row: { phase_types: [] }, reads: { [ROUNDS]: [] } };
const bracketOf = (started: boolean) => ({
  row: {
    phase_types: ['pool', 'single_elim'],
    bracket: { id: 'b-1', type: 'single_elim', started },
  },
});

const text = () => document.body.textContent ?? '';
const said = () =>
  [...document.body.querySelectorAll('[role="status"], [role="alert"]')]
    .map((node) => node.textContent)
    .join(' ');
const dialog = () => document.body.querySelector('[role="dialog"]');
/** The group of radios a legend names. */
const group = (legend: string) =>
  [...document.body.querySelectorAll('legend')].find((l) => l.textContent === legend)!
    .parentElement!;
/** The cards' titles, in order. */
const cards = () =>
  [...group('Pick a format').querySelectorAll(':scope > div > label')].map(
    (card) => card.querySelector('.font-semibold')?.textContent,
  );
/** The radio of `label` in the group `legend` names, by its whole text. */
const option = (legend: string, label: string) =>
  [...group(legend).querySelectorAll('label')]
    .find((l) => l.textContent === label)!
    .querySelector('input')!;
const pick = (label: string) => act(async () => (control(label) as HTMLInputElement).click());
const sends = () =>
  vi
    .mocked(ApiClient.apiRequest)
    .mock.calls.filter(([, , init]) => init?.method && init.method !== 'GET')
    .map(([, path, init]) => [init!.method, path]);
async function tap(label: string, within: ParentNode = document.body) {
  const found = [...within.querySelectorAll('button')].find((b) => b.textContent === label)!;
  await act(async () => found.click());
  await opened.page.settle();
}
/** The server's answer to a DELETE or a PATCH, the reads as they were. */
function answer(method: string, failure: Record<string, unknown>) {
  const served = vi.mocked(ApiClient.apiRequest).getMockImplementation()!;
  vi.mocked(ApiClient.apiRequest).mockImplementation(async (base, path, init) =>
    init?.method === method
      ? ({ ok: false, kind: 'http', validationErrors: null, ...failure } as never)
      : served(base, path, init),
  );
}

const SIX = [
  'Pools, then single elimination',
  'Pools, then double elimination',
  'Pools only',
  'Swiss, then single elimination',
  'Bracket only',
  'Two pool rounds, then single elimination',
];

describe('the format cards', () => {
  it('six cards, each with its drawing, then Custom; the stored one is picked', async () => {
    opened = await openTab('format', NO_PHASES);
    expect(cards()).toEqual([...SIX, 'Custom']);
    const drawings = group('Pick a format').querySelectorAll('label svg[role="img"]');
    expect(drawings).toHaveLength(7);
    expect(drawings[1]!.getAttribute('aria-label')).toBe('Pools, then double elimination');
    expect((control(SIX[0]!) as HTMLInputElement).checked).toBe(true);
  });

  it('a team Tournament sees its four cards and Custom (ruling 1432)', async () => {
    opened = await openTab('format', {
      ...NO_PHASES,
      row: { phase_types: [], entrant_kind: 'team' },
    });
    expect(cards()).toEqual([
      'Pools, then single elimination',
      'Pools only',
      'Bracket only',
      'Two pool rounds, then single elimination',
      'Custom',
    ]);
  });

  it("a team Tournament's Custom offers no Swiss start and no double elimination", async () => {
    opened = await openTab('format', {
      ...NO_PHASES,
      row: { phase_types: [], entrant_kind: 'team' },
    });
    await pick('Custom');
    expect([...group('Start').querySelectorAll('label')].map((l) => l.textContent)).toEqual([
      'Pools',
      'No Pools',
    ]);
    expect([...group('Bracket').querySelectorAll('label')].map((l) => l.textContent)).toEqual([
      'no bracket',
      'single elimination',
    ]);
    expect(text()).toContain('Pool rounds');
  });

  it('Swiss, then single elimination: no rounds, no cut; the ranking kept; saved with its start', async () => {
    const two = {
      ...DEFAULT_FORMAT,
      poolRounds: 2,
      cuts: [{ goOn: 24, by: 'overall', tiers: null }],
      ranking: 'stage-first',
    };
    opened = await openTab('format', { ...NO_PHASES, row: { phase_types: [], format_json: two } });
    expect(text()).toContain('After round 1');
    await pick('Swiss, then single elimination');
    expect(text()).not.toContain('After round 1');
    expect(text()).not.toContain('Pool rounds');
    expect(text()).not.toContain('Pools venue');
    await tap('Save changes');
    expect(opened.saved[0]).toEqual({
      format: { ...DEFAULT_FORMAT, start: 'swiss', ranking: 'stage-first' },
    });
  });

  it('Custom: a start of four, the rounds with Pools only, an ending of three', async () => {
    opened = await openTab('format', NO_PHASES);
    await pick('Custom');
    expect([...group('Start').querySelectorAll('label')].map((l) => l.textContent)).toEqual([
      'Pools',
      'Swiss',
      'Pools, then Swiss',
      'No Pools',
    ]);
    expect([...group('Bracket').querySelectorAll('label')].map((l) => l.textContent)).toEqual([
      'no bracket',
      'single elimination',
      'double elimination',
    ]);
    expect(text()).toContain('Pool rounds');

    await act(async () => option('Start', 'Pools, then Swiss').click());
    await act(async () => option('Bracket', 'double elimination').click());
    expect(text()).not.toContain('Pool rounds');
    expect((control('Custom') as HTMLInputElement).checked).toBe(true);
    await tap('Save changes');
    expect(opened.saved[0]).toEqual({
      format: { ...DEFAULT_FORMAT, start: 'pools-swiss', ending: 'double_elim' },
    });
  });

  it('the sizes: sent with the format; one out of bounds is said, and nothing is sent', async () => {
    opened = await openTab('format', NO_PHASES);
    await act(async () => type(control('Pool size'), '20'));
    await tap('Save changes');
    expect(said()).toContain('A Pool size is 3 to 12.');
    expect(sends()).toEqual([]);

    await act(async () => type(control('Pool size'), '6'));
    // The bracket sizes "Generate bracket" takes, and the page's own.
    const choices = [...(control('Bracket size') as HTMLSelectElement).options].map((o) => o.value);
    expect(choices).toEqual(['', '4', '8', '16', '32', '64', '128']);
    await act(async () => type(control('Bracket size'), '16'));
    await tap('Save changes');
    expect(opened.saved[0]).toEqual({
      format: { ...DEFAULT_FORMAT, poolSize: 6, bracketSize: 16 },
    });
  });

  // S3, Task 10: the menu's Pools, Swiss and Bracket follow the new card without a reload.
  it('a stored format reads the Event list again; a refused one does not', async () => {
    const listReads = () =>
      vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith(EVENTS_READ)).length;
    opened = await openTab('format', NO_PHASES);
    await pick('Pools only');
    const before = listReads();
    await tap('Save changes');
    expect(listReads()).toBe(before + 1);

    answer('PATCH', { status: 409, code: 'format_round_drawn', detail: 'x', details: null });
    await pick('Swiss, then single elimination');
    await tap('Save changes');
    expect(listReads()).toBe(before + 1);
  });

  it('Pools only has no bracket size', async () => {
    opened = await openTab('format', NO_PHASES);
    await pick('Pools only');
    expect(text()).toContain('Pool size');
    expect(text()).not.toContain('Bracket size');
  });
});

describe('a card a phase of the Tournament rules out', () => {
  it('Pools that exist close the cards without Pools, each saying why', async () => {
    opened = await openTab('format');
    expect(isClosed(control('Swiss, then single elimination'))).toBe(true);
    expect(isClosed(control('Bracket only'))).toBe(true);
    expect(isClosed(control('Pools only'))).toBe(false);
    expect(text()).toContain('This tournament has Pools already');
  });

  it('round 2 prepared closes the cards of one round (Review Focus 5)', async () => {
    const two = {
      ...DEFAULT_FORMAT,
      poolRounds: 2,
      cuts: [{ goOn: 8, by: 'overall', tiers: null }],
    };
    opened = await openTab('format', {
      row: { format_json: two },
      reads: { [ROUNDS]: [POOL_ROUND_ONE, { ...POOL_ROUND_ONE, round: 2, state: 'prepared' }] },
    });
    expect(isClosed(control('Pools, then single elimination'))).toBe(true);
    expect(isClosed(control('Two pool rounds, then single elimination'))).toBe(false);
    expect(text()).toContain('Delete the later pool rounds first');
  });

  it('a started bracket closes the cards of another ending, with the reason', async () => {
    opened = await openTab('format', bracketOf(true));
    expect(isClosed(control('Pools, then double elimination'))).toBe(true);
    expect(isClosed(control('Pools only'))).toBe(true);
    expect(isClosed(control('Two pool rounds, then single elimination'))).toBe(false);
    expect(text()).toContain('A bout of the bracket has started, so the bracket stays as it is.');
  });
});

// Ruling 66: single to double before any bracket bout starts.
describe('a bracket not started, and a format without it', () => {
  it('the Save asks, deletes the bracket, then saves the format', async () => {
    opened = await openTab('format', bracketOf(false));
    expect(isClosed(control('Pools, then double elimination'))).toBe(false);
    await pick('Pools, then double elimination');
    await tap('Save changes');
    expect(dialog()?.textContent).toContain(
      'Delete the bracket and change to “Pools, then double elimination”?',
    );
    expect(sends()).toEqual([]);
    await tap('Delete the bracket', dialog()!);
    expect(sends().slice(0, 2)).toEqual([
      ['DELETE', BRACKET],
      ['PATCH', TOURNAMENT],
    ]);
    expect(opened.saved[1]).toEqual({ format: { ...DEFAULT_FORMAT, ending: 'double_elim' } });
  });

  it('Cancel deletes nothing and saves nothing', async () => {
    opened = await openTab('format', bracketOf(false));
    await pick('Pools only');
    await tap('Save changes');
    await tap('Cancel', dialog()!);
    expect(sends()).toEqual([]);
    expect(dialog()).toBeNull();
  });

  it('a bout scored meanwhile: the delete is refused, said, and the format is not saved', async () => {
    opened = await openTab('format', bracketOf(false));
    answer('DELETE', {
      status: 409,
      code: 'scored_bouts_would_be_discarded',
      detail: '1 bout in this phase has been scored.',
      details: { scoredMatches: 1 },
    });
    await pick('Pools, then double elimination');
    await tap('Save changes');
    await tap('Delete the bracket', dialog()!);
    expect(sends()).toEqual([['DELETE', BRACKET]]);
    expect(said()).toContain('A bout of the bracket was scored in the meantime');
  });

  it('a bracket made again before the save: its refusal is said in words', async () => {
    opened = await openTab('format', bracketOf(false));
    answer('PATCH', {
      status: 409,
      code: null,
      detail: 'This Tournament has a single_elim phase.',
      details: { reason: 'format_drops_phase', phase: 'single_elim' },
    });
    await pick('Pools, then double elimination');
    await tap('Save changes');
    await tap('Delete the bracket', dialog()!);
    expect(said()).toContain('This tournament has a phase this format does not run.');

    // The bracket is gone: a second Save asks nothing and deletes nothing again.
    vi.mocked(ApiClient.apiRequest).mockClear();
    await tap('Save changes');
    expect(dialog()).toBeNull();
    expect(sends()[0]).toEqual(['PATCH', TOURNAMENT]);
  });
});

// Ruling 69: a stored format that cannot be read is said, and a new one saved replaces it.
describe('a stored format that cannot be read', () => {
  it('says so; the default card, saved, replaces it', async () => {
    // The API cannot read its rounds either: their read fails (found on the stack).
    opened = await openTab('format', {
      row: { phase_types: [], format_json: { poolRounds: 9 } },
      reads: { [ROUNDS]: FAILED_READ },
    });
    expect(said()).toContain("This tournament's stored format cannot be read.");
    expect((control(SIX[0]!) as HTMLInputElement).checked).toBe(true);
    await tap('Save changes');
    expect(opened.saved[0]).toEqual({ format: DEFAULT_FORMAT });
  });
});

// The review of S3 (finding 4): the refusal names the bracket another organiser made meanwhile.
describe('a bracket made by another organiser after the tab was read', () => {
  const POOLS_ONLY = { row: { phase_types: ['pool'] } };
  const madeMeanwhile = (started: boolean) =>
    answer('PATCH', {
      status: 409,
      code: null,
      detail: 'This Tournament has a single_elim phase.',
      details: { reason: 'format_drops_phase', phase: 'single_elim', phaseId: 'b-2', started },
    });

  it('not started: the next Save asks, deletes it, then saves', async () => {
    opened = await openTab('format', POOLS_ONLY);
    madeMeanwhile(false);
    await pick('Pools only');
    await tap('Save changes');
    expect(said()).toContain('This tournament has a phase this format does not run.');
    expect(dialog()).toBeNull();

    await tap('Save changes');
    expect(dialog()?.textContent).toContain('Delete the bracket and change to “Pools only”?');
    vi.mocked(ApiClient.apiRequest).mockClear();
    await tap('Delete the bracket', dialog()!);
    expect(sends()[0]).toEqual(['DELETE', '/api/v1/phases/b-2']);
  });

  it('started: the cards that drop it close, with the reason', async () => {
    opened = await openTab('format', POOLS_ONLY);
    madeMeanwhile(true);
    await pick('Pools only');
    await tap('Save changes');
    expect(isClosed(control('Pools only'))).toBe(true);
    expect(text()).toContain('A bout of the bracket has started, so the bracket stays as it is.');
  });
});
