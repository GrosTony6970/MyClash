import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';

/**
 * An answer that comes after a switch (ruling 1089). Marie draws round 2 of the Longsword, or makes its
 * Pools again, and the answer can take 18 seconds. Meanwhile she opens round 1, or the Sabre. The late
 * answer never paints over what she now looks at, asks no question whose yes would go to it, and what it
 * says names the Longsword.
 *
 * Both Tournaments play two rounds (Ada, Ben, Cleo and Dan in Pool 1); the Sabre's Pools are "Sabre Pool 1"
 * and "Sabre Pool 2".
 */
const ADDRESS = await vi.hoisted(async () => (await import('./page.pool-rounds.address')).ADDRESS);
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({
    replace: (href: string) => ADDRESS.replaced.push(href),
    push: () => undefined,
  }),
  useSearchParams: () => new URLSearchParams(ADDRESS.query),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('@/components/organizer-event-context', () => ({
  useOrganizerSelectedEvent: () => ({
    events: [{ id: 'ev1', status: 'running', timezone: 'Europe/Paris' }],
  }),
}));
vi.mock('./_tabs/MatchesTab', () => ({ MatchesTab: () => null }));
vi.mock('./_tabs/StandingsTab', () => ({ StandingsTab: () => null }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

import {
  DRAWN_AT,
  button,
  failed,
  openPage,
  press,
  reads,
  round2,
  said,
  sent,
  text,
} from './page.pool-rounds.fixtures';
import { serveAfter, serveTwo, shown, waiting } from './page.late-answer.fixtures';

const DONE = { ok: true, data: {} };
const FAULT = { ...failed('INTERNAL'), status: 500 };
const FOUGHT = failed('scored_bouts_would_be_discarded', { scoredMatches: 2 });
const POOLS = '/api/v1/tournaments/t1/pools';

const DRAWN = round2({ state: 'drawn', repeatedBouts: 0 });

describe.each(['Round 1', 'Sabre'])('a draw answered after she opened: %s', (to) => {
  it.each([
    ['a fault', FAULT, 'Longsword · Round 2: '],
    [
      'a refusal',
      failed('round_changed_meanwhile'),
      'Longsword · Round 2: The round kept changing while it was drawn: try again.',
    ],
    [
      'another draw first',
      failed('round_already_drawn'),
      'Longsword · Round 2: This round is drawn already: read it again.',
    ],
    ['fought bouts', FOUGHT, 'Longsword · Round 2: Nothing was changed. There is a question'],
    ['done', DONE, 'Longsword · Round 2: Round 2 is drawn.'],
  ])('%s: the page stays as it was', async (_what, answer, words) => {
    serveTwo({ round2: DRAWN });
    await openPage('round=2');
    await press(button('Draw round 2 again'));
    await press(button(to));
    const before = shown();
    expect(before.pools).toEqual([to === 'Sabre' ? 'Sabre Pool 2' : 'Pool 1']);
    expect(before.panel).toBe(to === 'Sabre');

    await waiting[0]!.answer(answer);

    expect(shown()).toEqual(before);
    expect(said()).toContain(words);
  });
});

describe('a draw, and the rounds beside it', () => {
  it('back on round 2, the Pools of the draw are read, and shown', async () => {
    serveTwo();
    await openPage('round=2');
    await press(button('Draw round 2'));
    await press(button('Round 1'));
    serveAfter(DRAWN);
    await waiting[0]!.answer(FAULT);
    const before = reads(POOLS);

    await press(button('Round 2'));

    expect(reads(POOLS)).toBe(before + 1);
    expect(shown().round).toBe('Round 2');
    expect(button('Draw round 2 again')).toBeTruthy();
  });

  // The panel that would ask was closed, and the one she opened again knows nothing of it.
  it('back on round 2 before the answer: she is told that a question waits', async () => {
    serveTwo({ round2: DRAWN });
    await openPage('round=2');
    await press(button('Draw round 2 again'));
    await press(button('Round 1'));
    await press(button('Round 2'));

    await waiting[0]!.answer(FOUGHT);

    expect(shown().question).toBeNull();
    expect(said()).toContain('There is a question to answer first: press the button again.');
    expect(said()).not.toContain('Longsword');
  });

  // Ruling 76. The panel that said it was closed, and she was never told.
  it('done, and its bouts outgrow their block: said on round 2, when she is back', async () => {
    const WARNING = 'These bouts need 45 more minutes than their programme block.';
    serveTwo({ round2: DRAWN });
    await openPage('round=2');
    await press(button('Draw round 2 again'));
    await press(button('Round 1'));

    await waiting[0]!.answer({ ok: true, data: { overBlock: { minutes: 45 } } });

    expect(text()).not.toContain(WARNING);
    await press(button('Round 2'));
    expect(text()).toContain(WARNING);
    await press(button('Sabre'));
    expect(text()).not.toContain(WARNING);
  });

  // The panel of round 3 is the one of round 2 with another number: it kept the question.
  it('a question about round 2 is not asked over round 3', async () => {
    serveTwo({ round2: DRAWN }, undefined, 3);
    await openPage('round=2');
    await press(button('Draw round 2 again'));
    await waiting[0]!.answer(FOUGHT);
    expect(shown().question).toContain('2 bouts of these pools have already been fought.');

    await press(button('Round 3'));

    expect(shown().round).toBe('Round 3');
    expect(shown().question).toBeNull();
  });
});

describe.each(['Round 2', 'Sabre'])('Generate Pools answered after she opened: %s', (to) => {
  it.each([
    ['a fault', FAULT, 'Longsword · Round 1: '],
    [
      'a refusal',
      failed('pools_changed_meanwhile'),
      'Longsword · Round 1: Somebody else was changing this tournament',
    ],
    [
      'Pools exist',
      failed('pool_phase_exists'),
      'Longsword · Round 1: Nothing was changed. There is a question to answer first',
    ],
    ['fought bouts', FOUGHT, 'Longsword · Round 1: Nothing was changed.'],
    ['done', DONE, ''],
    [
      'done, an entrant who is out not followed',
      { ok: true, data: { outFollowFailed: true } },
      'Longsword · Round 1: Saved, but the unfought Pool bouts',
    ],
  ])('%s: the page stays as it was', async (_what, answer, words) => {
    serveTwo({ round2: DRAWN });
    await openPage();
    await press(button('Regenerate'));
    await press(button(to));
    const before = shown();
    expect(before.pools).toEqual([to === 'Sabre' ? 'Sabre Pool 1' : 'Pool 2']);

    await waiting[0]!.answer(answer);

    expect(shown()).toEqual(before);
    expect(said()).toContain(words);
  });

  it('a format without Pools: said in a toast now, and on the Longsword when she is back', async () => {
    const WORDS = "This tournament's format has no Pools. Add them to the format first.";
    const refusal = failed('phase_not_in_format', { reason: 'phase_not_in_format', phase: 'pool' });
    serveTwo();
    await openPage();
    await press(button('Regenerate'));
    await press(button(to));

    await waiting[0]!.answer(refusal);

    expect(said()).toContain(`Longsword · Round 1: ${WORDS}`);
    await press(button('Longsword'));
    expect(shown().alerts.join()).toContain(WORDS);
  });

  it('what was said or asked about the Longsword does not follow her', async () => {
    serveTwo();
    await openPage();
    await press(button('Regenerate'));
    await waiting[0]!.answer(failed('pools_changed_meanwhile'));
    expect(shown().alerts).toHaveLength(1);

    await press(button(to));

    expect(shown().alerts).toEqual([]);
  });
});

describe('two reads of one view that cross', () => {
  const named = (name: string) => ({
    ok: true,
    data: {
      rounds: [{ round: 1, phaseId: 'ph1', drawnAt: null }],
      pools: [{ id: 'p1', name, round: 1, members: [] }],
    },
  });

  /** The first read of the page failed, and Retry was pressed twice: both reads still out. */
  async function twoReads() {
    serveTwo({}, (path) => path === POOLS);
    await openPage();
    await waiting.find(({ path }) => path === POOLS)!.answer(FAULT);
    await press(button('Retry'));
    await press(button('Retry'));
    const both = waiting.filter(({ path }) => path === POOLS).slice(1);
    expect(both).toHaveLength(2);
    return both;
  }

  it('the one that started later wins, whichever answers last', async () => {
    const [older, newer] = await twoReads();
    await newer!.answer(named('Pool 7'));
    await older!.answer(named('Pool 6'));
    expect(shown().pools).toEqual(['Pool 7']);
  });

  it('the newer one fails first: the older one is still shown', async () => {
    const [older, newer] = await twoReads();
    await newer!.answer(FAULT);
    await older!.answer(named('Pool 6'));
    expect(shown().pools).toEqual(['Pool 6']);
  });

  it("the same for the rounds' states: a newer read that fails leaves the older one its place", async () => {
    const STATES = '/api/v1/tournaments/t1/pool-rounds';
    let opened = false;
    serveTwo({ round2: DRAWN }, (path) => opened && path === STATES);
    await openPage('round=2');
    opened = true;
    // Two draws, each a fault, and each reads the rounds again.
    for (const at of [0, 1]) {
      await press(button('Draw round 2 again'));
      await waiting.filter(({ path }) => path.endsWith('/draw'))[at]!.answer(FAULT);
    }
    const [older, newer] = waiting.filter(({ path }) => path === STATES);

    await newer!.answer(FAULT);
    await older!.answer({ ok: true, data: [round2({ state: 'drawn', repeatedBouts: 1 })] });

    expect(text()).toContain('Bouts between Fighters who already met: 1.');
  });

  it('the older one is shown while the newer one is out, and stays when it fails', async () => {
    const [older, newer] = await twoReads();
    await older!.answer(named('Pool 6'));
    expect(shown().pools).toEqual(['Pool 6']);
    await newer!.answer(FAULT);
    expect(shown().pools).toEqual(['Pool 6']);
  });
});

describe('the picks of a tie', () => {
  const tie = (part: number, ...names: string[]) => ({
    poolId: null,
    places: 1,
    entrantIds: names.map((name) => `side-${name}`),
    into: part === 0 ? ('upper' as const) : ('lower' as const),
    part,
  });
  const box = (name: string) =>
    [...document.body.querySelectorAll('label')]
      .find((label) => label.textContent === name)!
      .querySelector('input')!;
  const picks = () =>
    sent().map(([, , body]) => (body as { tiePicks?: string[][] }).tiePicks ?? null);

  it('a pick that no longer fits goes: the next draw carries the new one only', async () => {
    serveTwo({ round2: round2({ ties: [tie(0, 'Ben', 'Cleo')] }) });
    await openPage('round=2');
    await press(box('Ben'));
    await press(button('Draw round 2'));
    serveAfter(round2({ ties: [tie(0, 'Cleo', 'Dan')] }));
    await waiting[0]!.answer(failed('tie_pick_stale'));
    expect(text()).toContain('The names picked no longer fit the tie: pick again.');
    expect(button('Draw round 2').disabled).toBe(true);

    await press(box('Cleo'));
    await press(button('Draw round 2'));

    expect(picks()).toEqual([[['side-Ben']], [['side-Cleo']]]);
  });

  it('another tie read meanwhile starts with nobody ticked, whatever the draw answered', async () => {
    serveTwo({ round2: round2({ ties: [tie(0, 'Ben', 'Cleo')] }) });
    await openPage('round=2');
    await press(box('Cleo'));
    await press(button('Draw round 2'));
    serveAfter(round2({ ties: [tie(0, 'Cleo', 'Dan')] }));

    await waiting[0]!.answer(failed('round_changed_meanwhile'));

    expect(box('Cleo').checked).toBe(false);
    expect(button('Draw round 2').disabled).toBe(true);
  });

  // The Upper tie is as it was, so the read alone changes nothing: the second line went stale.
  it('a stale pick of the second line starts the picks again from the first', async () => {
    const tiers = { upper: 2, lower: 2 };
    serveTwo({ round2: round2({ tiers, ties: [tie(0, 'Ben', 'Cleo')] }) });
    await openPage('round=2');
    await press(box('Ben'));
    await press(button('Draw round 2'));
    await waiting[0]!.answer(failed('tie_at_cut', { ties: [tie(1, 'Cleo', 'Dan')] }));
    await press(box('Dan'));
    await press(button('Draw round 2'));
    expect(text()).toContain('For the Lower Pools');

    await waiting[1]!.answer(failed('tie_pick_stale'));

    expect(text()).toContain('For the Upper Pools');
    expect(box('Ben').checked).toBe(false);
    expect(picks()).toEqual([[['side-Ben']], [['side-Ben'], ['side-Dan']]]);
  });
});

describe('a question about fought bouts', () => {
  it('is asked over the round as it is read again, and sends the count', async () => {
    serveTwo({ round2: DRAWN });
    await openPage('round=2');
    await press(button('Draw round 2 again'));
    const before = reads(POOLS);

    await waiting[0]!.answer(FOUGHT);

    expect(reads(POOLS)).toBe(before + 1);
    await press(button('Yes, regenerate'));
    expect((sent()[1]![2] as { again: unknown }).again).toEqual({
      drawnAt: DRAWN_AT,
      discardScoredResults: 2,
    });
  });
});
