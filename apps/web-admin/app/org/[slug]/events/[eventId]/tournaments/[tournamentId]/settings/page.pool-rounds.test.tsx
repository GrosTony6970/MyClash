import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FORMAT } from '@myclash/types/tournament-format';
import * as ApiClient from '@myclash/api-client';
import { type } from '../../../archived-page.fixtures';
import { button, isClosed, POOL_ROUND_ONE } from './page.fixtures';
import { control, openTab, TOURNAMENT, type OpenedTab } from './page.rules.fixtures';

/**
 * The pool rounds on the Format tab (S2 part 2, Task 15; spec "Format"). Marie gives Longsword two
 * rounds: 24 go on after round 1, by Pool place, and the ranking takes every round, stage first.
 * One Save sends the format, then the venues. A part a drawn round or a started bout settled stays
 * shown, closed, with its reason; a refused save is said in words, and sends no venue.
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
const TWO = {
  ...DEFAULT_FORMAT,
  poolRounds: 2,
  cuts: [{ goOn: 24, by: 'by-pool-place', tiers: null }],
  ranking: 'stage-first',
};
const text = () => document.body.textContent ?? '';
const said = () =>
  [...document.body.querySelectorAll('[role="status"], [role="alert"]')]
    .map((node) => node.textContent)
    .join(' ');
/** The radio a label names, by its whole text or the start of it. */
const pick = (label: string) => act(async () => (control(label) as HTMLInputElement).click());
const set = (label: string, value: string) => act(async () => type(control(label), value));
/** Each save sent, in order: its method and path. */
const sends = () =>
  vi
    .mocked(ApiClient.apiRequest)
    .mock.calls.filter(([, , init]) => init?.method && init.method !== 'GET')
    .map(([, path, init]) => [init!.method, path]);
async function save() {
  await act(async () => button('Save changes').click());
  await opened.page.settle();
}

/** S3: two rounds are a card; the rounds line is Custom's alone. */
const TWO_ROUNDS = 'Two pool rounds, then single elimination';

describe('the pool rounds of a Tournament', () => {
  it('one round: its card, no rounds line, no cut and no ranking', async () => {
    opened = await openTab('format');
    expect((control('Pools, then single elimination') as HTMLInputElement).checked).toBe(true);
    expect(text()).not.toContain('Pool rounds');
    expect(text()).not.toContain('After round 1');
    expect(text()).not.toContain('Last round only');
  });

  it('a team Tournament of two rounds: the teams who go on, and a venue per round (ruling 1427)', async () => {
    opened = await openTab('format', { row: { entrant_kind: 'team' } });
    await pick(TWO_ROUNDS);
    expect(text()).toContain('After round 1');
    expect(text()).toContain('Teams who go on');
    expect(text()).not.toContain('Fighters who go on');
    expect(text()).toContain('Pools venue, round 2');
  });

  it('two rounds: who goes on, how, and the ranking, sent first, then a venue per round', async () => {
    opened = await openTab('format');
    await pick(TWO_ROUNDS);
    await set('Fighters who go on', '24');
    await pick('By Pool place');
    await pick('All rounds, stage first');
    await set('Pools venue, round 2', 'v-2');
    await save();

    expect(opened.saved).toEqual([
      { format: TWO },
      {
        pools: [
          { round: 1, venueId: 'v-1' },
          { round: 2, venueId: 'v-2' },
        ],
        // Several pool rounds have no Swiss phase (0313): its pick is not shown; its stored
        // venue goes back as it was.
        swiss: 'v-1',
        bracket: 'v-1',
      },
    ]);
    expect(sends().map(([method]) => method)).toEqual(['PATCH', 'PUT']);
  });

  // S2 part 3, Task 12: after round 1, 16 go Upper, 16 Lower, with 2 seats of the bracket.
  it('levels: Upper and Lower, and what the Lower Pools are for, sent with the cut', async () => {
    opened = await openTab('format');
    await pick(TWO_ROUNDS);
    await pick('Levels: those who do not go on fight in Lower Pools');
    expect(text()).not.toContain('Fighters who go on');
    await set('Upper level: Fighters', '16');
    await set('Lower level: Fighters', '16');
    await pick('Seats for the Lower Pools');
    await set('Number of seats', '2');
    await save();

    expect(opened.saved[0]).toEqual({
      format: {
        ...DEFAULT_FORMAT,
        poolRounds: 2,
        cuts: [{ goOn: 16, by: 'overall', tiers: { lower: 16, back: { way: 'seats', seats: 2 } } }],
        ranking: 'last-round',
      },
    });
  });

  // The review of S2 part 3: the API refuses this in English; the screen says it first, in words.
  it('levels with no Upper number: the rule is said, and nothing is sent', async () => {
    opened = await openTab('format');
    await pick(TWO_ROUNDS);
    await pick('Levels: those who do not go on fight in Lower Pools');
    await save();

    expect(said()).toContain('Levels need a number of Fighters for the Upper level.');
    expect(sends()).toEqual([]);
  });

  // Slice 6 part 2: a team Tournament's levels, ranking cards and rules speak of teams.
  it('a team Tournament: the levels and the ranking cards speak of teams, so does the rule', async () => {
    opened = await openTab('format', { row: { entrant_kind: 'team' } });
    await pick(TWO_ROUNDS);
    await pick('Levels: those who do not go on fight in Lower Pools');
    expect(text()).toContain('Upper level: teams');
    expect(text()).toContain('Lower level: teams');
    expect(text()).toContain("The average of a team's rounds. Going further always ranks higher.");
    expect(text()).toContain("The average of a team's rounds. One that was cut can finish above");
    expect(text()).not.toContain('Fighter');
    await save();

    expect(said()).toContain('Levels need a number of teams for the Upper level.');
    expect(sends()).toEqual([]);
  });

  it('a team Tournament: more teams into round 3 than fought round 2 is said of teams', async () => {
    const three = {
      ...DEFAULT_FORMAT,
      poolRounds: 3,
      cuts: [
        { goOn: 8, by: 'overall', tiers: null },
        { goOn: 12, by: 'overall', tiers: null },
      ],
      ranking: 'last-round',
    };
    opened = await openTab('format', { row: { entrant_kind: 'team', format_json: three } });
    await pick('All rounds, stage first');
    await save();

    expect(said()).toContain('More teams cannot go on to round 3 than fought round 2.');
    expect(sends()).toEqual([]);
  });

  it('levels turned off again: the cut has none', async () => {
    const tiered = {
      ...TWO,
      cuts: [{ goOn: 16, by: 'overall', tiers: { lower: null, back: { way: 'common' } } }],
    };
    opened = await openTab('format', { row: { format_json: tiered } });
    expect((control('One common table') as HTMLInputElement).checked).toBe(true);
    await pick('Levels: those who do not go on fight in Lower Pools');
    await save();
    expect(opened.saved[0]).toEqual({
      format: { ...TWO, cuts: [{ goOn: 16, by: 'overall', tiers: null }] },
    });
  });

  it('round 2 drawn and started: fewer rounds, its cut and the card closed, each saying why', async () => {
    const drawn = { ...POOL_ROUND_ONE, round: 2, started: true };
    opened = await openTab('format', {
      row: { format_json: TWO },
      reads: { [ROUNDS]: [POOL_ROUND_ONE, drawn] },
    });
    expect(isClosed(control('Pools, then single elimination'))).toBe(true);
    expect(isClosed(control('Fighters who go on'))).toBe(true);
    expect(isClosed(control('Last round only'))).toBe(true);
    expect(text()).toContain('Delete the later pool rounds first');
    expect(text()).toContain('The next round is drawn already');
    expect(text()).toContain('A bout of round 2 has started, so the ranking cannot change.');
  });

  it('a refused format is said in words, and no venue is sent', async () => {
    opened = await openTab('format');
    const served = vi.mocked(ApiClient.apiRequest).getMockImplementation()!;
    vi.mocked(ApiClient.apiRequest).mockImplementation(async (base, path, init) =>
      init?.method === 'PATCH'
        ? ({
            ok: false,
            kind: 'http',
            status: 409,
            code: 'format_round_drawn',
            detail: 'Round 2 is drawn already.',
            details: null,
            validationErrors: null,
          } as never)
        : served(base, path, init),
    );
    await pick(TWO_ROUNDS);
    await save();

    expect(said()).toContain(
      'The next round is drawn already, so who goes on after this round cannot change.',
    );
    expect(sends().map(([method]) => method)).toEqual(['PATCH']);
  });
});
