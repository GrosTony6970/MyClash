/**
 * What the inbox says of held declared orders (slice 5, Call 17; recon Call 10): each refusal in
 * its own words in EN and FR, never the server's English, Discard's own question, and no line that
 * names a Fighter of the orders.
 */
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { describe, expect, it } from 'vitest';
import type { RejectedEntry } from '../offline/db';
import { PAIR, TEAM_BOUT } from '../offline/sync.orders.fixtures';
import { discardQuestion, entryLabel, heldBoutLine, heldWhoLine } from './held-hit';
import { heldReason } from './refusal-copy';

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

/** A held pair of three named Fighters a side, refused with `code`. */
const held = (code: string | undefined): RejectedEntry => ({
  kind: 'orders',
  clientUuid: 'pair-1',
  matchId: 'm1',
  sequence: 0,
  occurredAt: '2026-10-10T10:00:00.000Z',
  orders: PAIR,
  bout: TEAM_BOUT,
  createdAt: 0,
  attempts: 0,
  rejectedReason: `the API's English for ${code}`,
  ...(code ? { rejectedCode: code } : {}),
  rejectedAt: 0,
});

const WORDS: [string, string][] = [
  ['orders_already_declared', 'pad.quarantine.ordersAlreadyDeclared'],
  ['orders_bout_started', 'pad.quarantine.ordersBoutStarted'],
  ['orders_not_a_side', 'pad.quarantine.ordersNotASide'],
  ['orders_incomplete', 'pad.quarantine.ordersIncomplete'],
];

describe('heldReason of declared orders', () => {
  it.each(WORDS)('%s says its own words, in EN and in FR', (code, key) => {
    for (const t of [en, fr]) {
      expect(t(key)).not.toMatch(/^\[/);
      expect(heldReason(held(code), t)).toBe(t(key));
    }
    expect(fr(key)).not.toBe(en(key));
  });

  // A locked bout, an Event over, a tablet not allowed on the bout, a bout gone from the server: a
  // new pair meets the same refusal, so the sentence never says "enter the orders again".
  it.each(['match_locked', 'event_results_frozen', 'FORBIDDEN', 'match_not_found'])(
    '%s says the orders were not accepted, and never to enter them again',
    (code) => {
      expect(heldReason(held(code), en)).toBe(
        'The server did not accept these orders. Discard them, then ask an organiser.',
      );
      expect(heldReason(held(code), fr)).toBe(fr('pad.quarantine.ordersAskAnOrganiser'));
      expect(fr('pad.quarantine.ordersAskAnOrganiser')).not.toMatch(/^\[/);
      expect(heldReason(held(code), en)).not.toMatch(/again/i);
      expect(heldReason(held(code), fr)).not.toMatch(/de nouveau/i);
    },
  );

  it.each(['BAD_REQUEST', 'a_code_of_a_newer_api', undefined, 'database_refused'])(
    '%s says the orders’ own refusal, never the server’s English nor a sentence that says Retry',
    (code) => {
      for (const t of [en, fr]) {
        expect(t('pad.quarantine.ordersRefused')).not.toMatch(/^\[/);
        expect(heldReason(held(code), t)).toBe(t('pad.quarantine.ordersRefused'));
      }
    },
  );
});

describe('the inbox row of declared orders', () => {
  it('is labelled "Declared orders", in EN and in FR', () => {
    expect(entryLabel(held('orders_incomplete'), en)).toBe('Declared orders');
    expect(entryLabel(held('orders_incomplete'), fr)).toBe('Ordres déclarés');
  });

  it('Discard asks its own question, in EN and in FR', () => {
    expect(discardQuestion(held('orders_incomplete'), en)).toMatchObject({
      title: 'Discard these orders?',
      description:
        'The orders stay as the server holds them. Enter them again before the Start if they are wrong.',
    });
    const question = discardQuestion(held('orders_incomplete'), fr);
    expect(question.title).toBe(fr('pad.quarantine.discardOrdersTitle'));
    expect(question.description).toBe(fr('pad.quarantine.discardOrdersBody'));
    expect(question.title).not.toBe(fr('pad.quarantine.discardLineupTitle'));
    expect(question.description).not.toMatch(/^\[/);
  });

  it('no line of it names a Fighter of the orders: no "who" line at all', () => {
    const names = PAIR.teams.flatMap((team) => team.places.map((place) => place.name ?? ''));
    expect(names.filter(Boolean)).toHaveLength(5);
    for (const code of [...WORDS.map(([one]) => one), 'match_locked', undefined]) {
      for (const t of [en, fr]) {
        const row = held(code);
        expect(heldWhoLine(row, t)).toBeNull();
        const text = [entryLabel(row, t), heldBoutLine(row), heldReason(row, t)].join(' ');
        for (const name of names.filter(Boolean)) expect(text).not.toContain(name);
      }
    }
  });
});
