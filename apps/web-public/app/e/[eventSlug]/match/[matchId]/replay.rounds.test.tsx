// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  BEAT,
  BEST_OF_3,
  DUELS,
  ROUNDS,
  ROUND_HITS,
  board,
  button,
  chosen,
  click,
  closed,
  counter,
  key,
  line,
  listRow,
  lit,
  markup,
  open,
  page,
  play,
  small,
  takeSaid,
  text,
  wait,
} from './replay-page.fixtures';

/** The replay of a bout of rounds or of duels (rulings 1954, 1966, 1967; the design's tests 4 and 5). */
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
vi.mock('../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));

describe('a bout of rounds', () => {
  it('a best of 3 plays each round once, with the rounds won in the counter and beside the buttons', async () => {
    await open(ROUNDS, ROUND_HITS, BEST_OF_3);
    const wins = () => text('[data-testid="rounds-won"]');
    expect([board(), chosen(), counter(), wins()]).toEqual([
      '1–0',
      '3',
      'Round 3/3 · Rounds 2–1',
      '2–1',
    ]);
    const before = markup();
    await play();
    const seen: unknown[] = [];
    const look = () => seen.push([board(), chosen(), lit(), counter(), wins()]);
    look();
    for (const beats of [1, 1, 1.5, 1, 1, 1, 1.5, 1]) {
      await wait(BEAT * beats);
      look();
    }
    expect(seen).toEqual([
      ['0–0', '1', null, 'Round 1/3 · Rounds 0–0', '0–0'],
      ['1–0', '1', '1', 'Round 1/3 · Rounds 0–0', '0–0'],
      ['1–0', '1', '1', 'Round 1/3 · Rounds 1–0', '1–0'],
      ['0–0', '2', null, 'Round 2/3 · Rounds 1–0', '1–0'],
      ['0–1', '2', '2', 'Round 2/3 · Rounds 1–0', '1–0'],
      ['0–2', '2', '3', 'Round 2/3 · Rounds 1–0', '1–0'],
      ['0–2', '2', '3', 'Round 2/3 · Rounds 1–1', '1–1'],
      ['0–0', '3', null, 'Round 3/3 · Rounds 1–1', '1–1'],
      ['1–0', '3', '4', 'Round 3/3 · Rounds 2–1', '2–1'],
    ]);
    await wait(BEAT);
    expect(takeSaid()).toEqual(['End of the replay: Léa Fontaine 2, Marc Petit 1 in rounds']);
    expect(markup()).toBe(before);
  });

  it('a button of the rounds pauses it at the start of that round; a tap on a hit of another round goes there', async () => {
    await open(ROUNDS, ROUND_HITS, BEST_OF_3);
    await play();
    await click(button('2')!);
    expect([board(), chosen(), !!button('Play')]).toEqual(['0–0', '2', true]);
    expect(counter()).toBe('Round 2/3 · Rounds 1–0');
    await play();
    await wait(BEAT);
    expect([board(), lit()]).toEqual(['0–1', '2']);
    await click(listRow(4));
    expect([board(), chosen(), lit(), !!button('Play')]).toEqual(['1–0', '3', '4', true]);
    await key('Home');
    expect([board(), chosen()]).toEqual(['0–0', '3']);
  });

  it('Home on the line of round 3, while nothing plays, stays on round 3', async () => {
    await open(ROUNDS, ROUND_HITS, BEST_OF_3);
    await key('Home');
    expect([chosen(), board(), small()]).toEqual(['3', '1–0', '0–0']);
  });

  it('a series of duels has its pill in the place of the bout’s code, and a last rest on the duels won', async () => {
    await open(ROUNDS, ROUND_HITS, DUELS);
    const pill = () => text('[data-testid="duel-pill"]');
    expect([board(), pill()]).toEqual(['2–1', null]);
    expect(page().textContent).toContain('LSW-SF1');
    const lines = () => page().querySelectorAll('.rounded-xl.p-6 > p').length;
    const before = lines();
    await play();
    expect([board(), pill(), lines()]).toEqual(['0–0', 'Duel 1 of 2 · 0–0', before]);
    await wait(BEAT * (2 + 1.5 + 3 + 1.5 + 1));
    expect([board(), pill(), chosen()]).toEqual(['1–0', 'Extra duel · 1–1', 'Extra duel']);
    await wait(BEAT);
    expect([board(), pill(), !!button('Pause'), lines()]).toEqual(['2–1', null, true, before]);
    // Another count: the points of a duel do not slide into the duels won.
    expect(page().querySelectorAll('.motion-tick-up')).toHaveLength(0);
    await wait(BEAT * 1.5);
    expect([board(), !!button('Play')]).toEqual(['2–1', true]);
    expect(page().textContent).toContain(
      'End of the replay: Léa Fontaine 2, Marc Petit 1 in duels',
    );
  });

  it.each([
    ['duel', DUELS, 'This duel has no exchanges.'],
    ['round', BEST_OF_3, 'This round has no exchanges.'],
  ])(
    'a %s that nobody fought says so in its own words, and blames nobody',
    async (_what, summary, words) => {
      const lost = { ...closed(2, 0, 0, 'blue'), endReason: 'duel_lost' };
      const rounds = [closed(1, 1, 0), lost, closed(3, 1, 0)];
      const hits = ROUND_HITS.filter((one) => one.round_number !== 2);
      await open({ ...ROUNDS, rounds_json: rounds }, hits, summary);
      await click(button('2')!);
      expect(page().textContent).toContain(words);
      expect(page().textContent).not.toContain('No exchanges yet.');
    },
  );
});

describe('a bout that does not play', () => {
  it.each([
    ['in play', { status: 'running', winner_registration_id: null, end_reason: null }],
    ['voided', { status: 'voided' }],
    ['hidden from the public', { hiddenFromPublic: true }],
    ['given up', { end_reason: 'black_card' }],
    ['whose line ends elsewhere', { red_score: 4 }],
  ])('%s has no button', async (_what, row) => {
    await open(row);
    expect(button('Play')).toBeUndefined();
    expect(line()).not.toBeNull();
  });
});
