/**
 * A change of fighter held in Review (slice 2b, call 2, ruling 1192): what it is, which bout, who
 * goes on, and why, in the reader's language. Never the server's English.
 */
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { describe, expect, it } from 'vitest';
import type { RejectedEntry } from '../offline/db';
import { canSendAgain } from '../offline/can-send-again';
import { discardQuestion, entryLabel, heldBoutLine, heldWhoLine } from './held-hit';
import { heldReason } from './refusal-copy';

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);
const API_WORDS = 'English of the API';

const held = (over: Partial<RejectedEntry> = {}): RejectedEntry => ({
  kind: 'lineup',
  clientUuid: 'tap-1',
  matchId: 'm1',
  sequence: 0,
  occurredAt: '2026-12-02T10:00:00.000Z',
  lineup: {
    teamId: 'team-lyon',
    teamName: 'Lyon',
    turn: 2,
    position: 2,
    teamSlotId: 'slot-chloe',
    name: 'Chloé',
    rewrites: null,
  },
  bout: { label: 'T1-M3', red: 'Lyon', blue: 'Paris' },
  createdAt: 0,
  attempts: 0,
  rejectedReason: API_WORDS,
  rejectedAt: 0,
  ...over,
});

describe('a held change of fighter in the inbox', () => {
  it('is named "Change of fighter"', () => {
    expect(entryLabel(held(), en)).toBe('Change of fighter');
    expect(entryLabel(held(), fr)).toBe('Changement de combattant');
  });

  it('names its bout, and its team and who goes on at which number', () => {
    expect(heldBoutLine(held())).toBe('T1-M3 · Lyon – Paris');
    expect(heldWhoLine(held(), en)).toBe('Lyon: Chloé as number 2');
    expect(heldWhoLine(held(), fr)).toBe('Lyon : Chloé au poste 2');
  });

  it('names an empty seat by its number', () => {
    const empty = held({
      lineup: { ...held().lineup!, position: 3, teamSlotId: null, name: null },
    });
    expect(heldWhoLine(empty, en)).toBe('Lyon: Fighter 3');
    expect(heldWhoLine(empty, fr)).toBe('Lyon : combattant 3');
  });

  it('asks its own question before it is discarded', () => {
    expect(discardQuestion(held(), en)).toMatchObject({
      title: 'Discard this change of fighter?',
      description: en('pad.quarantine.discardLineupBody'),
    });
    expect(discardQuestion(held(), fr).title).toBe('Supprimer ce changement de combattant ?');
  });
});

/** Every code 2a's line-up door holds a change for (2a call 14), and the words each gets. */
const HELD_CODES: Array<[string, string]> = [
  ['event_results_frozen', 'scoring.quarantine.eventOver'],
  ['match_locked', 'scoring.quarantine.boutLocked'],
  ['match_not_found', 'pad.quarantine.boutGone'],
  ['clock_press_too_old', 'pad.quarantine.lineupTooOld'],
  ['scored_before_reset', 'pad.quarantine.lineupBeforeReset'],
  ['lineup_not_a_side', 'pad.quarantine.lineupNotASide'],
  // Our own code: the tablet's store holds the row damaged; it was never sent (closing A Minor 1).
  ['lineup_row_damaged', 'pad.quarantine.lineupDamaged'],
  ['entry_id_taken', 'pad.quarantine.entryIdTaken'],
  ['database_refused', 'pad.quarantine.databaseRefused'],
  ['FORBIDDEN', 'scoring.quarantine.notAllowed'],
  // The refused shape (2a T10, `lineups.dto.test.ts`).
  ['BAD_REQUEST', 'pad.quarantine.lineupRefused'],
  ['a_code_of_a_newer_api', 'pad.quarantine.lineupRefused'],
];

describe('why a change of fighter is held', () => {
  it.each(HELD_CODES)('%s is said in both languages, never in the API’s English', (code, key) => {
    for (const t of [en, fr]) {
      const reason = heldReason(held({ rejectedCode: code }), t);
      expect(reason).toBe(t(key));
      expect(reason).not.toBe(API_WORDS);
      expect(reason).not.toMatch(/^\[?(scoring|pad)\./);
    }
    expect(heldReason(held({ rejectedCode: code }), fr)).not.toBe(
      heldReason(held({ rejectedCode: code }), en),
    );
  });

  it('with no code at all, never in the API’s English either', () => {
    expect(heldReason(held(), en)).toBe(en('pad.quarantine.lineupRefused'));
  });

  it('a hit with an unknown code still shows the server’s own words', () => {
    const hit = held({ kind: 'exchange', rejectedCode: 'a_code_of_a_newer_api' });
    expect(heldReason(hit, en)).toBe(API_WORDS);
  });

  it('lineup_not_a_side says both ways out, and keeps its Retry beside Discard', () => {
    const notASide = held({ rejectedCode: 'lineup_not_a_side' });
    expect(heldReason(notASide, en)).toContain('Retry if the team is put back on this bout');
    expect(heldReason(notASide, fr)).toContain("Réessayez si l'équipe revient sur cet assaut");
    expect(canSendAgain(notASide)).toBe(true);
  });

  it('a damaged change offers no Retry in its words, as in its buttons: the server never saw it', () => {
    const damaged = held({ rejectedCode: 'lineup_row_damaged' });
    expect(heldReason(damaged, en)).not.toMatch(/Retry|server/);
    expect(heldReason(damaged, fr)).not.toMatch(/Réessayez|serveur/);
    expect(canSendAgain(damaged)).toBe(false);
  });

  it.each(['clock_press_too_old', 'scored_before_reset', 'entry_id_taken'])(
    'offers Discard alone for %s: a new send meets the same answer',
    (code) => {
      expect(canSendAgain(held({ rejectedCode: code }))).toBe(false);
    },
  );
});
